// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true and GROCY_LABEL_PRINTER_RUN_SERVER=false
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, describe, test } from 'node:test';
import { add, api, create, createProduct, createStockFixtures, pantryId, quantityUnitId } from './helpers.mjs';

let spec, ids;

before(async () => {
    await createStockFixtures();
    spec = await api('GET', '/openapi/specification');

    const
        product = await createProduct({ min_stock_amount: 10 }),
        barcode = `contract-${Date.now()}`;
    await create('product_barcodes', { name: undefined, product_id: product, barcode });
    const
        [booking] = await add(product, 2, { price: 1.5, best_before_date: '2000-01-01', note: 'note' }),
        [entry] = await api('GET', `/stock/products/${product}/entries`),
        // So that every list of /stock/volatile has an item to check
        tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await add(await createProduct(), 1, { best_before_date: tomorrow });
    await add(await createProduct({ due_type: 2 }), 1, { best_before_date: '2000-01-01' });
    const recipe = await create('recipes');
    await create('recipes_pos', { name: undefined, recipe_id: recipe, product_id: product, amount: 1, qu_id: quantityUnitId });
    const chore = await create('chores', { period_type: 'daily', start_date: '2030-01-01 08:00:00' });
    await api('POST', `/chores/${chore}/execute`, {}, 200);
    const battery = await create('batteries', { charge_interval_days: 10 });
    await api('POST', `/batteries/${battery}/charge`, {}, 200);
    await create('tasks', { category_id: await create('task_categories'), due_date: '2030-01-01' });

    ids = {
        productId: product, barcode, entryId: entry.id, bookingId: booking.id, transactionId: booking.transaction_id,
        locationId: pantryId, entity: 'locations', objectId: pantryId, recipeId: recipe, choreId: chore, batteryId: battery
    };
});

// Deviations of the implementation from the specification, so that new ones fail
const KNOWN = {
    '/userfields/{entity}/{objectId}': ['$ is not an object'], // an empty list without values
    '/user': ['$ is not an object'], // an array of one user
    '/stock/products/{productId}': ['$.default_location is missing'],
    '/stock/products/by-barcode/{barcode}': ['$.default_location is missing'],
    '/chores/{choreId}': ['$.track_count is missing'],
    '/batteries/{batteryId}': ['$.chore is missing']
};

// Checks types and documented fields. The specification declares no field as nullable, so nulls pass,
// and userfields are only sent when the entity has some defined.
function mismatches(value, schema, path = '$', strict = false) {
    if (value === null) return [];
    if (schema.$ref) return mismatches(value, spec.components.schemas[schema.$ref.split('/').pop()], path, strict);
    if (schema.type === 'array') {
        if (!Array.isArray(value)) return [`${path} is not an array`];
        return [...new Set(value.flatMap(item => mismatches(item, schema.items ?? {}, `${path}[]`, strict)))];
    }
    if (schema.type === 'object' || schema.properties) {
        if (typeof value !== 'object' || Array.isArray(value)) return [`${path} is not an object`];
        return Object.entries(schema.properties ?? {}).flatMap(([name, property]) =>
            name in value ? mismatches(value[name], property, `${path}.${name}`, strict) : name === 'userfields' ? [] : [`${path}.${name} is missing`]);
    }
    const valid = {
        integer: Number.isInteger,
        number: v => typeof v === 'number',
        string: v => typeof v === 'string',
        // SQLite has no booleans
        boolean: v => typeof v === 'boolean' || !strict && (v === 0 || v === 1)
    }[schema.type];
    return !valid || valid(value) ? [] : [`${path} is ${typeof value}, not ${schema.type}`];
}

describe('specification', () => {
    test('documents exactly the API routes', async () => {
        const
            source = await readFile(new URL('../../routes.php', import.meta.url), 'utf8'),
            normalize = (method, path) => `${method.toUpperCase()} ${path.replace(/\{[^}]+\}/g, '{}')}`,
            routes = [...source.slice(source.indexOf("$app->group('/api'")).matchAll(/\$group->(get|post|put|delete)\('([^']+)'/gi)]
                .map(([, method, path]) => normalize(method, path))
                .filter(route => route !== 'GET /openapi/specification'),
            documented = Object.entries(spec.paths).flatMap(([path, operations]) =>
                Object.keys(operations).map(method => normalize(method, path)));
        assert.deepEqual(documented.sort(), routes.sort());
    });

    test('matches real responses', async t => {
        for (const [template, operations] of Object.entries(spec.paths)) {
            const schema = operations.get?.responses?.['200']?.content?.['application/json']?.schema;
            if (!schema || template.startsWith('/objects/') || template.includes('external-lookup') || template.startsWith('/print/')) continue;
            await t.test(template, async () => {
                const
                    path = template.replace(/\{(\w+)\}/g, (match, name) => ids[name] ?? { userId: 1, settingKey: 'locale' }[name] ?? match),
                    response = await api('GET', path);
                if (template === '/stock/volatile') assert.ok(Object.values(response).every(list => list.length), 'an empty list');
                assert.deepEqual(mismatches(response, schema), KNOWN[template] ?? []);
            });
        }
    });

    test('returns booleans as booleans', { todo: 'booleans are sent as 0 and 1' }, async () => {
        const schema = spec.paths['/chores'].get.responses['200'].content['application/json'].schema;
        assert.deepEqual(mismatches(await api('GET', '/chores'), schema, '$', true), []);
    });

    test('matches real objects', async t => {
        for (const [entity, name] of [
            ['products', 'Product'], ['quantity_units', 'QuantityUnit'], ['locations', 'Location'], ['shopping_locations', 'ShoppingLocation'],
            ['product_barcodes', 'ProductBarcode'], ['chores', 'Chore'], ['batteries', 'Battery'], ['tasks', 'Task'], ['task_categories', 'TaskCategory']
        ]) {
            await t.test(entity, async () => {
                if (entity === 'shopping_locations') await create(entity);
                const objects = await api('GET', `/objects/${entity}`);
                assert.ok(objects.length, 'no object to check');
                assert.deepEqual(mismatches(objects, { type: 'array', items: { $ref: `#/components/schemas/${name}` } }), []);
            });
        }
    });
});
