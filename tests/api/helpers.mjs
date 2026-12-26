import assert from 'node:assert/strict';

export const
    BASE_URL = process.env.GROCY_TEST_URL ?? 'http://127.0.0.1:8080',

    api = async (method, path, body, status = body === undefined && method !== 'GET' ? 204 : 200) => {
        const
            response = await fetch(`${BASE_URL}/api${path}`, {
                method,
                headers: body && { 'Content-Type': 'application/json' },
                body: body && JSON.stringify(body)
            }),
            text = await response.text();
        assert.equal(response.status, status, `${method} ${path}: ${text}`);
        return text ? JSON.parse(text) : null;
    };

let sequence = 0;
export const
    uniqueName = prefix => `test-${prefix}-${process.pid}-${Date.now()}-${++sequence}`,

    create = async (entity, data) => {
        const { created_object_id } = await api('POST', `/objects/${entity}`, { name: uniqueName(entity), ...data }, 200);
        return Number(created_object_id);
    },

    waitForApp = async (baseUrl = BASE_URL) => {
        // The first requests run the database migrations
        for (let attempt = 0; attempt < 60; attempt++) {
            const response = await fetch(`${baseUrl}/`).catch(() => null);
            if (response?.ok) return;
            await new Promise(resolve => setTimeout(resolve, 1000));
        }
        throw new Error(`${baseUrl} did not become ready`);
    };

export let quantityUnitId, pantryId, cellarId;

export const
    createStockFixtures = async () => {
        await waitForApp();
        quantityUnitId = await create('quantity_units');
        pantryId = await create('locations');
        cellarId = await create('locations');
    },

    createProduct = data => create('products', { location_id: pantryId, qu_id_stock: quantityUnitId, qu_id_purchase: quantityUnitId, ...data }),
    post = (productId, action, body, status = 200) => api('POST', `/stock/products/${productId}/${action}`, body, status),
    add = (productId, amount, extra) => post(productId, 'add', { amount, location_id: pantryId, ...extra }),
    entries = productId => api('GET', `/stock/products/${productId}/entries`),

    assertStock = async (productId, amount, opened = 0) => {
        const details = await api('GET', `/stock/products/${productId}`);
        assert.equal(Number(details.stock_amount), amount, 'stock amount');
        assert.equal(Number(details.stock_amount_opened), opened, 'opened amount');
    },

    assertLocations = async (productId, expected) => {
        const actual = {};
        for (const entry of await entries(productId)) actual[entry.location_id] = (actual[entry.location_id] ?? 0) + Number(entry.amount);
        assert.deepEqual(actual, expected);
    };
