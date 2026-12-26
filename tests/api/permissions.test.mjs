// Run against a second fresh, disposable instance with authentication enabled, given as GROCY_TEST_AUTH_URL
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { waitForApp } from './helpers.mjs';

const BASE_URL = process.env.GROCY_TEST_AUTH_URL;

async function login(username, password) {
    const
        response = await fetch(`${BASE_URL}/login`, {
            method: 'POST',
            body: new URLSearchParams({ username, password }),
            redirect: 'manual'
        }),
        cookie = response.headers.getSetCookie().find(c => c.startsWith('grocy_session_access_token='));
    assert.ok(cookie, `login of ${username}`);
    return cookie.split(';')[0];
}

async function call(headers, method, path, body) {
    const
        response = await fetch(`${BASE_URL}/api${path}`, {
            method,
            headers: { ...headers, ...body && { 'Content-Type': 'application/json' } },
            body: body && JSON.stringify(body),
            redirect: 'manual'
        }),
        text = await response.text();
    return { status: response.status, body: text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text };
}

const
    BARCODE = 'permission-barcode',
    isRefused = ({ body }) => Boolean(body?.error_message?.startsWith('Permission missing'));

describe('authentication and permissions', { skip: !BASE_URL && 'GROCY_TEST_AUTH_URL is not set' }, () => {
    let admin, hierarchy;

    const asAdmin = async (method, path, body) => {
        const response = await call(admin, method, path, body);
        assert.ok(response.status < 300, `${method} ${path}: ${JSON.stringify(response.body)}`);
        return response.body;
    };

    async function userWith(...permissions) {
        const username = `user-${Date.now()}-${Math.random().toString(36).slice(2)}`;
        await asAdmin('POST', '/users', { username, first_name: '', last_name: '', password: 'password', picture_file_name: null });
        const id = Number((await asAdmin('GET', '/users')).find(u => u.username === username).id);
        await asAdmin('PUT', `/users/${id}/permissions`, { permissions: permissions.map(name => Number(hierarchy.find(p => p.name === name).id)) });
        return { id, username, headers: { Cookie: await login(username, 'password') } };
    }

    before(async () => {
        await waitForApp(BASE_URL);
        admin = { Cookie: await login('admin', 'admin') };
        hierarchy = await asAdmin('GET', '/objects/permission_hierarchy');
        // The by-barcode routes check permissions only once the barcode has matched a product
        const
            { created_object_id: location } = await asAdmin('POST', '/objects/locations', { name: `location-${Date.now()}` }),
            { created_object_id: unit } = await asAdmin('POST', '/objects/quantity_units', { name: `unit-${Date.now()}` }),
            { created_object_id: product } = await asAdmin('POST', '/objects/products', { name: `product-${Date.now()}`, location_id: location, qu_id_stock: unit, qu_id_purchase: unit });
        await asAdmin('POST', '/objects/product_barcodes', { product_id: product, barcode: BARCODE });
    });

    test('requests without valid credentials are refused', async () => {
        for (const headers of [{}, { 'GROCY-API-KEY': 'wrong' }, { Cookie: 'grocy_session_access_token=wrong' }]) {
            assert.equal((await call(headers, 'GET', '/stock')).status, 401);
        }
    });

    test('an API key authenticates like its user', async () => {
        await fetch(`${BASE_URL}/manageapikeys/new?description=test`, { headers: admin, redirect: 'manual' });
        const
            page = await (await fetch(`${BASE_URL}/manageapikeys`, { headers: admin })).text(),
            [key] = page.match(/\b[0-9a-f]{48}\b/) ?? [];
        assert.ok(key, 'API key on the management page');
        assert.equal((await call({ 'GROCY-API-KEY': key }, 'GET', '/user')).body[0].username, 'admin');
    });

    test('the calendar secret opens the calendar feed only', async () => {
        const
            { url } = await asAdmin('GET', '/calendar/ical/sharing-link'),
            secret = new URL(url).searchParams.get('secret');
        assert.equal((await fetch(`${BASE_URL}/api/calendar/ical?secret=${secret}`)).status, 200);
        assert.equal((await call({}, 'GET', '/calendar/ical')).status, 401);
        assert.equal((await call({}, 'GET', '/calendar/ical?secret=wrong')).status, 401);
        assert.equal((await call({}, 'GET', `/stock?secret=${secret}`)).status, 401);
        assert.equal((await call({ 'GROCY-API-KEY': secret }, 'GET', '/stock')).status, 401);
    });

    // [permission, method, path, body]. Allowed calls may still fail validation.
    const guarded = [
        ['STOCK_PURCHASE', 'POST', '/stock/products/999999/add', { amount: 1 }],
        ['STOCK_CONSUME', 'POST', '/stock/products/999999/consume', { amount: 1 }],
        ['STOCK_CONSUME', 'POST', '/recipes/999999/consume'],
        ['STOCK_TRANSFER', 'POST', '/stock/products/999999/transfer', { amount: 1 }],
        ['STOCK_OPEN', 'POST', '/stock/products/999999/open', { amount: 1 }],
        ['STOCK_INVENTORY', 'POST', '/stock/products/999999/inventory', { new_amount: 1 }],
        ['STOCK_EDIT', 'PUT', '/stock/entry/999999', { amount: 1 }],
        ['STOCK_EDIT', 'POST', '/stock/bookings/999999/undo'],
        ['STOCK_EDIT', 'POST', '/stock/products/999998/merge/999999'],
        ['STOCK_EDIT', 'POST', '/stock/products/999999/copy'],
        ['SHOPPINGLIST_ITEMS_ADD', 'POST', '/stock/shoppinglist/add-product', {}],
        ['SHOPPINGLIST_ITEMS_DELETE', 'POST', '/stock/shoppinglist/clear', { list_id: 999999 }],
        ['SHOPPINGLIST_ITEMS_DELETE', 'POST', '/stock/shoppinglist/remove-product', {}],
        ...['add-missing-products', 'add-overdue-products', 'add-expired-products', 'copy']
            .map(action => ['SHOPPINGLIST_ITEMS_ADD', 'POST', `/stock/shoppinglist/${action}`, { list_id: 999999 }]),
        ['SHOPPINGLIST_ITEMS_ADD', 'POST', '/recipes/999999/add-not-fulfilled-products-to-shoppinglist', {}],
        ['SHOPPINGLIST', 'GET', '/print/shoppinglist/thermal'],
        ['STOCK_EDIT', 'POST', '/stock/transactions/999999/undo'],
        ...[['STOCK_PURCHASE', 'add'], ['STOCK_CONSUME', 'consume'], ['STOCK_TRANSFER', 'transfer'], ['STOCK_OPEN', 'open'], ['STOCK_INVENTORY', 'inventory']]
            .map(([permission, action]) => [permission, 'POST', `/stock/products/by-barcode/${BARCODE}/${action}`, {}]),
        ['MASTER_DATA_EDIT', 'GET', '/stock/barcodes/external-lookup/999999'],
        ['MASTER_DATA_EDIT', 'PUT', '/userfields/locations/999999', {}],
        ['MASTER_DATA_EDIT', 'PUT', '/objects/locations/999999', {}],
        ['MASTER_DATA_EDIT', 'DELETE', '/objects/locations/999999'],
        ['MASTER_DATA_EDIT', 'POST', '/objects/locations', {}],
        ['MASTER_DATA_EDIT', 'POST', '/chores/999998/merge/999999'],
        ['RECIPES', 'POST', '/objects/recipes', {}],
        ['RECIPES_MEALPLAN', 'POST', '/objects/meal_plan', {}],
        ['EQUIPMENT', 'POST', '/objects/equipment', {}],
        ['CHORE_TRACK_EXECUTION', 'POST', '/chores/999999/execute', {}],
        ['CHORE_UNDO_EXECUTION', 'POST', '/chores/executions/999999/undo'],
        ['BATTERIES_TRACK_CHARGE_CYCLE', 'POST', '/batteries/999999/charge', {}],
        ['BATTERIES_UNDO_CHARGE_CYCLE', 'POST', '/batteries/charge-cycles/999999/undo'],
        ['TASKS_MARK_COMPLETED', 'POST', '/tasks/999999/complete', {}],
        ['TASKS_UNDO_EXECUTION', 'POST', '/tasks/999999/undo'],
        ['USERS_READ', 'GET', '/users'],
        ['USERS_CREATE', 'POST', '/users', {}],
        ['USERS_EDIT', 'DELETE', '/users/999999'],
        ['ADMIN', 'GET', '/users/1/permissions'],
        ['ADMIN', 'PUT', '/users/1/permissions', { permissions: [1] }],
        ['ADMIN', 'POST', '/users/1/permissions', { permission_id: 1 }]
    ];

    test('each action is refused without its permission and allowed with it', async t => {
        const
            nobody = await userWith(),
            holders = {};
        for (const [permission, method, path, body] of guarded) {
            await t.test(`${method} ${path}`, async () => {
                const refused = await call(nobody.headers, method, path, body);
                assert.ok(isRefused(refused), JSON.stringify(refused.body));
                // The chore execution, by-barcode and thermal print routes turn the refusal into a 400
                assert.equal(refused.status, permission.startsWith('CHORE_') || /by-barcode|thermal/.test(path) ? 400 : 403);
                holders[permission] ??= await userWith(permission);
                const allowed = await call(holders[permission].headers, method, path, body);
                assert.ok(!isRefused(allowed), JSON.stringify(allowed.body));
                assert.notEqual(allowed.status, 401);
            });
        }
    });

    test('editing yourself and editing others are separate permissions', async () => {
        const
            self = await userWith('USERS_EDIT_SELF'),
            other = await userWith(),
            data = username => ({ username, first_name: 'x', last_name: 'x', password: '', picture_file_name: null });
        assert.equal((await call(self.headers, 'PUT', `/users/${self.id}`, data(self.username))).status, 204);
        assert.equal((await call(self.headers, 'PUT', `/users/${other.id}`, data(other.username))).status, 403);
        const editor = await userWith('USERS_EDIT');
        assert.equal((await call(editor.headers, 'PUT', `/users/${other.id}`, data(other.username))).status, 204);
    });

    // Upstream has no permission check on these, so a user without any permission gets through
    for (const [name, path, todo] of [
        ['copying a recipe', '/recipes/999999/copy', 'CopyRecipe does not check the RECIPES permission'],
        ['calculating chore assignments', '/chores/executions/calculate-next-assignments', 'CalculateNextExecutionAssignments checks no permission']
    ]) {
        test(`${name} needs a permission`, { todo }, async () => {
            const nobody = await userWith();
            assert.equal((await call(nobody.headers, 'POST', path, {})).status, 403);
        });
    }

    for (const [name, method, todo] of [
        ['uploading a file', 'PUT', 'UploadFile checks no permission'],
        ['deleting a file', 'DELETE', 'DeleteFile checks no permission']
    ]) {
        test(`${name} needs a permission`, { todo }, async () => {
            const
                nobody = await userWith(),
                path = `/files/userfiles/${Buffer.from('permission.txt').toString('base64')}`;
            assert.equal((await call(nobody.headers, method, path)).status, 403);
        });
    }
});
