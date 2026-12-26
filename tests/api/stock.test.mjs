// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';

const BASE_URL = process.env.GROCY_TEST_URL ?? 'http://127.0.0.1:8080';

async function api(method, path, body, status = body === undefined && method !== 'GET' ? 204 : 200) {
	const response = await fetch(`${BASE_URL}/api${path}`, {
		method,
		headers: body && { 'Content-Type': 'application/json' },
		body: body && JSON.stringify(body)
	});
	const text = await response.text();
	assert.equal(response.status, status, `${method} ${path}: ${text}`);
	return text ? JSON.parse(text) : null;
}

let sequence = 0;
let quantityUnitId, pantryId, cellarId;

async function create(entity, data) {
	const name = `test-${entity}-${Date.now()}-${++sequence}`;
	const { created_object_id } = await api('POST', `/objects/${entity}`, { name, ...data }, 200);
	return Number(created_object_id);
}

function createProduct() {
	return create('products', { location_id: pantryId, qu_id_stock: quantityUnitId, qu_id_purchase: quantityUnitId });
}

const post = (productId, action, body, status = 200) => api('POST', `/stock/products/${productId}/${action}`, body, status);
const add = (productId, amount, extra) => post(productId, 'add', { amount, location_id: pantryId, ...extra });
const undo = ([{ transaction_id }]) => api('POST', `/stock/transactions/${transaction_id}/undo`);

async function assertStock(productId, amount, opened = 0) {
	const details = await api('GET', `/stock/products/${productId}`);
	assert.equal(Number(details.stock_amount), amount, 'stock amount');
	assert.equal(Number(details.stock_amount_opened), opened, 'opened amount');
}

async function assertLocations(productId, expected) {
	const entries = await api('GET', `/stock/products/${productId}/entries`);
	const actual = {};
	for (const entry of entries) actual[entry.location_id] = (actual[entry.location_id] ?? 0) + Number(entry.amount);
	assert.deepEqual(actual, expected);
}

before(async () => {
	// The first requests run the database migrations
	for (let attempt = 0; attempt < 60; attempt++) {
		const response = await fetch(`${BASE_URL}/api/system/info`).catch(() => null);
		if (response?.ok && response.headers.get('content-type')?.includes('json')) break;
		await new Promise(resolve => setTimeout(resolve, 1000));
	}
	quantityUnitId = await create('quantity_units');
	pantryId = await create('locations');
	cellarId = await create('locations');
});

describe('add', () => {
	test('accumulates stock', async () => {
		const id = await createProduct();
		await add(id, 3);
		await add(id, 2);
		await assertStock(id, 5);
	});

	test('rejects a missing or non-positive amount', async () => {
		const id = await createProduct();
		await post(id, 'add', {}, 400);
		await post(id, 'add', { amount: 0 }, 400);
		await post(id, 'add', { amount: -1 }, 400);
		await assertStock(id, 0);
	});

	test('rejects an unknown product', async () => {
		await post(999999, 'add', { amount: 1 }, 400);
	});

	test('can be undone', async () => {
		const id = await createProduct();
		await undo(await add(id, 3));
		await assertStock(id, 0);
	});
});

describe('consume', () => {
	test('reduces stock', async () => {
		const id = await createProduct();
		await add(id, 5);
		await post(id, 'consume', { amount: 2 });
		await assertStock(id, 3);
	});

	test('takes the entry that is due first', async () => {
		const id = await createProduct();
		await add(id, 2, { best_before_date: '2999-01-02' });
		await add(id, 2, { best_before_date: '2999-01-01' });
		await post(id, 'consume', { amount: 3 });
		const entries = await api('GET', `/stock/products/${id}/entries`);
		assert.deepEqual(entries.map(e => [e.best_before_date, Number(e.amount)]), [['2999-01-02', 1]]);
	});

	test('rejects more than the stock', async () => {
		const id = await createProduct();
		await add(id, 1);
		await post(id, 'consume', { amount: 2 }, 400);
		await assertStock(id, 1);
	});

	test('can be undone', async () => {
		const id = await createProduct();
		await add(id, 5);
		await undo(await post(id, 'consume', { amount: 2 }));
		await assertStock(id, 5);
		await assertLocations(id, { [pantryId]: 5 });
	});

	test('records the requested transaction type', { todo: 'ConsumeProduct reads transaction_type only when a transactiontype field is also sent' }, async () => {
		const id = await createProduct();
		await add(id, 2);
		const [booking] = await post(id, 'consume', { amount: 1, transaction_type: 'inventory-correction' });
		assert.equal(booking.transaction_type, 'inventory-correction');
	});
});

describe('open', () => {
	test('marks part of the stock as opened', async () => {
		const id = await createProduct();
		await add(id, 3);
		await post(id, 'open', { amount: 1 });
		await assertStock(id, 3, 1);
	});

	test('rejects more than the unopened stock', async () => {
		const id = await createProduct();
		await add(id, 2);
		await post(id, 'open', { amount: 2 });
		await post(id, 'open', { amount: 1 }, 400);
		await assertStock(id, 2, 2);
	});

	test('can be undone', async () => {
		const id = await createProduct();
		await add(id, 2);
		await undo(await post(id, 'open', { amount: 2 }));
		await assertStock(id, 2);
	});
});

describe('transfer', () => {
	const transfer = (id, amount, status) =>
		post(id, 'transfer', { amount, location_id_from: pantryId, location_id_to: cellarId }, status);

	test('moves stock without changing the total', async () => {
		const id = await createProduct();
		await add(id, 5);
		await transfer(id, 2);
		await assertStock(id, 5);
		await assertLocations(id, { [pantryId]: 3, [cellarId]: 2 });
	});

	test('rejects more than the source location holds', async () => {
		const id = await createProduct();
		await add(id, 1);
		await transfer(id, 2, 400);
		await assertLocations(id, { [pantryId]: 1 });
	});

	test('of part of an entry can be undone', async () => {
		const id = await createProduct();
		await add(id, 5);
		await undo(await transfer(id, 2));
		await assertStock(id, 5);
		await assertLocations(id, { [pantryId]: 5 });
	});

	test('of a whole entry can be undone', async () => {
		const id = await createProduct();
		await add(id, 2);
		await undo(await transfer(id, 2));
		await assertStock(id, 2);
		await assertLocations(id, { [pantryId]: 2 });
	});

	test('from a non-default location can be undone', { todo: 'UndoBooking recreates the source entry without its location_id' }, async () => {
		const id = await createProduct();
		await add(id, 2, { location_id: cellarId });
		await undo(await post(id, 'transfer', { amount: 2, location_id_from: cellarId, location_id_to: pantryId }));
		await assertStock(id, 2);
		await assertLocations(id, { [cellarId]: 2 });
	});

	test('of an opened entry keeps it opened when undone', { todo: 'UndoBooking recreates the source entry as unopened' }, async () => {
		const id = await createProduct();
		await add(id, 2);
		await post(id, 'open', { amount: 2 });
		await undo(await transfer(id, 2));
		await assertStock(id, 2, 2);
	});
});

describe('inventory', () => {
	test('raises and lowers stock to the given amount', async () => {
		const id = await createProduct();
		await post(id, 'inventory', { new_amount: 4, location_id: pantryId });
		await assertStock(id, 4);
		await post(id, 'inventory', { new_amount: 1 });
		await assertStock(id, 1);
	});

	test('rejects an unchanged amount', async () => {
		const id = await createProduct();
		await add(id, 2);
		await post(id, 'inventory', { new_amount: 2 }, 400);
	});

	test('can be undone', async () => {
		const id = await createProduct();
		await add(id, 2);
		await undo(await post(id, 'inventory', { new_amount: 5, location_id: pantryId }));
		await assertStock(id, 2);
		await undo(await post(id, 'inventory', { new_amount: 1 }));
		await assertStock(id, 2);
	});
});

describe('by barcode', () => {
	test('adds, opens, transfers, consumes and inventories the matching product', async () => {
		const id = await createProduct();
		const barcode = `barcode-${Date.now()}`;
		await api('POST', '/objects/product_barcodes', { product_id: id, barcode }, 200);
		const byBarcode = (action, body) => api('POST', `/stock/products/by-barcode/${barcode}/${action}`, body, 200);

		await byBarcode('add', { amount: 5, location_id: pantryId });
		await byBarcode('open', { amount: 1 });
		await byBarcode('transfer', { amount: 2, location_id_from: pantryId, location_id_to: cellarId });
		await assertStock(id, 5, 1);
		await assertLocations(id, { [pantryId]: 3, [cellarId]: 2 });
		await byBarcode('consume', { amount: 3 });
		await assertStock(id, 2);
		await byBarcode('inventory', { new_amount: 4, location_id: pantryId });

		const details = await api('GET', `/stock/products/by-barcode/${barcode}`);
		assert.equal(Number(details.stock_amount), 4);
	});

	test('rejects an unknown barcode', async () => {
		await api('POST', '/stock/products/by-barcode/unknown/add', { amount: 1 }, 400);
	});
});
