// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true,
// GROCY_STOCK_BARCODE_LOOKUP_PLUGIN=DemoBarcodeLookupPlugin and GROCY_LABEL_PRINTER_RUN_SERVER=false
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { add, api, assertLocations, assertStock, cellarId, create, createProduct, createStockFixtures, entries, pantryId, post, quantityUnitId } from './helpers.mjs';

before(createStockFixtures);

describe('stock entry', () => {
    const edit = (entry, changes, status = 200) => api('PUT', `/stock/entry/${entry.id}`, {
        amount: Number(entry.amount),
        best_before_date: entry.best_before_date,
        purchased_date: entry.purchased_date,
        location_id: entry.location_id,
        open: false,
        ...changes
    }, status);

    test('can be read and edited', async () => {
        const id = await createProduct();
        await add(id, 2);
        const [entry] = await entries(id);
        assert.equal((await api('GET', `/stock/entry/${entry.id}`)).stock_id, entry.stock_id);

        await edit(entry, { amount: 5, location_id: cellarId, best_before_date: '2999-05-05', price: 3, open: true });
        await assertStock(id, 5, 5);
        await assertLocations(id, { [cellarId]: 5 });
        const [edited] = await entries(id);
        assert.equal(edited.best_before_date, '2999-05-05');
        assert.equal(Number(edited.price), 3);
    });

    test('requires an amount', async () => {
        const id = await createProduct();
        await add(id, 2);
        const [entry] = await entries(id);
        await edit(entry, { amount: undefined }, 400);
        await assertStock(id, 2);
    });

    test('edit can be undone', async () => {
        const id = await createProduct();
        await add(id, 2);
        const
            [entry] = await entries(id),
            [{ transaction_id }] = await edit(entry, { amount: 5, location_id: cellarId });
        await api('POST', `/stock/transactions/${transaction_id}/undo`);
        await assertStock(id, 2);
        await assertLocations(id, { [pantryId]: 2 });
    });
});

describe('booking', () => {
    test('can be read and undone on its own', async () => {
        const
            id = await createProduct(),
            [booking] = await add(id, 2);
        assert.equal((await api('GET', `/stock/bookings/${booking.id}`)).transaction_type, 'purchase');
        await api('POST', `/stock/bookings/${booking.id}/undo`);
        await assertStock(id, 0);
        assert.equal(Number((await api('GET', `/stock/bookings/${booking.id}`)).undone), 1);
    });

    test('cannot be undone twice', async () => {
        const
            id = await createProduct(),
            [booking] = await add(id, 2);
        await api('POST', `/stock/bookings/${booking.id}/undo`);
        await api('POST', `/stock/bookings/${booking.id}/undo`, undefined, 400);
        await assertStock(id, 0);
    });

    test('cannot be undone when a later booking depends on it', { todo: 'UndoBooking ignores later bookings without a correlation id' }, async () => {
        const
            id = await createProduct(),
            [booking] = await add(id, 2);
        await post(id, 'consume', { amount: 1 });
        await api('POST', `/stock/bookings/${booking.id}/undo`, undefined, 400);
        await assertStock(id, 1);
    });

    test('unknown ids are rejected', async () => {
        await api('GET', '/stock/bookings/999999', undefined, 400);
        await api('POST', '/stock/bookings/999999/undo', undefined, 400);
        await api('GET', '/stock/transactions/999999', undefined, 400);
    });

    test('transaction lists its bookings', async () => {
        const
            id = await createProduct(),
            [{ transaction_id }] = await add(id, 2),
            bookings = await api('GET', `/stock/transactions/${transaction_id}`);
        assert.deepEqual(bookings.map(b => [Number(b.product_id), Number(b.amount)]), [[id, 2]]);
    });
});

describe('stock reads', () => {
    test('list current stock, locations and location entries', async () => {
        const id = await createProduct();
        await add(id, 2);
        await add(id, 3, { location_id: cellarId });

        const current = await api('GET', '/stock');
        assert.equal(Number(current.find(row => Number(row.product_id) === id).amount), 5);
        const locations = await api('GET', `/stock/products/${id}/locations`);
        assert.deepEqual(locations.map(l => Number(l.location_id)).sort((a, b) => a - b), [pantryId, cellarId]);
        const inCellar = await api('GET', `/stock/locations/${cellarId}/entries`);
        assert.equal(Number(inCellar.find(e => Number(e.product_id) === id).amount), 3);
    });

    test('sort overdue, expired and missing products', async () => {
        const
            overdue = await createProduct(),
            expired = await createProduct({ due_type: 2 }),
            missing = await createProduct({ min_stock_amount: 2 });
        await add(overdue, 1, { best_before_date: '2000-01-01' });
        await add(expired, 1, { best_before_date: '2000-01-01' });

        const
            volatile = await api('GET', '/stock/volatile'),
            ids = list => list.map(row => Number(row.product_id ?? row.id));
        assert.ok(ids(volatile.overdue_products).includes(overdue));
        assert.ok(!ids(volatile.overdue_products).includes(expired));
        assert.ok(ids(volatile.expired_products).includes(expired));
        assert.ok(ids(volatile.missing_products).includes(missing));
    });

    test('price history lists purchase prices', async () => {
        const id = await createProduct();
        await add(id, 1, { price: 4, purchased_date: '2020-01-01' });
        await add(id, 1, { price: 6, purchased_date: '2021-01-01' });
        const history = await api('GET', `/stock/products/${id}/price-history`);
        assert.deepEqual(history.map(h => [h.date, Number(h.price)]), [['2021-01-01', 6], ['2020-01-01', 4]]);
        await api('GET', '/stock/products/999999/price-history', undefined, 400);
    });
});

describe('product merge', () => {
    test('moves stock, barcodes and shopping list items to the kept product', async () => {
        const
            keep = await createProduct(),
            remove = await createProduct();
        await add(keep, 1);
        await add(remove, 2);
        const barcode = `merge-${Date.now()}`;
        await create('product_barcodes', { name: undefined, product_id: remove, barcode });
        await api('POST', '/stock/shoppinglist/add-product', { product_id: remove, product_amount: 3 }, 204);

        await api('POST', `/stock/products/${keep}/merge/${remove}`);
        await assertStock(keep, 3);
        assert.equal((await api('GET', `/stock/products/by-barcode/${barcode}`)).product.id, keep);
        const items = await api('GET', `/objects/shopping_list?query%5B%5D=product_id%3D${keep}`);
        assert.deepEqual(items.map(i => Number(i.amount)), [3]);
        await api('GET', `/objects/products/${remove}`, undefined, 404);
    });

    test('converts amounts between quantity units', async () => {
        const
            pack = await create('quantity_units'),
            keep = await createProduct(),
            remove = await createProduct({ qu_id_stock: pack, qu_id_purchase: pack });
        await create('quantity_unit_conversions', { name: undefined, from_qu_id: pack, to_qu_id: quantityUnitId, factor: 6 });
        await add(remove, 2);
        await api('POST', `/stock/products/${keep}/merge/${remove}`);
        await assertStock(keep, 12);
    });

    test('rejects the same or an unknown product', async () => {
        const id = await createProduct();
        await api('POST', `/stock/products/${id}/merge/${id}`, undefined, 400);
        await api('POST', `/stock/products/${id}/merge/999999`, undefined, 400);
        await api('POST', `/stock/products/abc/merge/${id}`, undefined, 400);
        await assertStock(id, 0);
    });
});

describe('product copy', () => {
    test('copies the product without its stock', async () => {
        const id = await createProduct({ min_stock_amount: 2 });
        await add(id, 2);
        const
            { created_object_id } = await api('POST', `/stock/products/${id}/copy`, undefined, 200),
            original = await api('GET', `/objects/products/${id}`),
            copy = await api('GET', `/objects/products/${created_object_id}`);
        assert.equal(copy.name, `Copy of ${original.name}`);
        assert.equal(Number(copy.min_stock_amount), 2);
        await assertStock(Number(created_object_id), 0);
    });

    test('rejects an unknown product', async () => {
        await api('POST', '/stock/products/999999/copy', undefined, 400);
    });
});

describe('external barcode lookup', () => {
    test('returns the product without saving it', async () => {
        const
            before = (await api('GET', '/objects/products')).length,
            found = await api('GET', `/stock/barcodes/external-lookup/lookup-${Date.now()}`);
        assert.match(found.name, /^LookedUpProduct_/);
        assert.equal((await api('GET', '/objects/products')).length, before);
    });

    test('saves the product and its barcode when asked', async () => {
        const
            barcode = `lookup-add-${Date.now()}`,
            found = await api('GET', `/stock/barcodes/external-lookup/${barcode}?add=true`);
        assert.equal((await api('GET', `/stock/products/by-barcode/${barcode}`)).product.id, Number(found.id));
    });

    test('reports nothing found and plugin errors', async () => {
        assert.equal(await api('GET', '/stock/barcodes/external-lookup/nothing'), null);
        await api('GET', '/stock/barcodes/external-lookup/error', undefined, 400);
    });
});

describe('label data', () => {
    test('for a product and a stock entry', async () => {
        const id = await createProduct();
        await add(id, 1);
        const
            [entry] = await entries(id),
            { name } = await api('GET', `/objects/products/${id}`);

        const product = await api('GET', `/stock/products/${id}/printlabel`);
        assert.equal(product.product, name);
        assert.equal(product.grocycode, `grcy:p:${id}`);
        const stockEntry = await api('GET', `/stock/entry/${entry.id}/printlabel`);
        assert.equal(stockEntry.grocycode, `grcy:p:${id}:${entry.stock_id}`);
    });
});
