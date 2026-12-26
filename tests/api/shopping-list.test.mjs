// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { add, api, create, createProduct, createStockFixtures } from './helpers.mjs';

before(createStockFixtures);

const action = (name, body, status = 204) => api('POST', `/stock/shoppinglist/${name}`, body, status);

async function items(listId) {
    const rows = await api('GET', `/objects/shopping_list?query%5B%5D=shopping_list_id%3D${listId}`);
    return Object.fromEntries(rows.map(row => [row.product_id, Number(row.amount)]));
}

describe('products on a list', () => {
    test('are added up and removed', async () => {
        const
            list = await create('shopping_lists'),
            id = await createProduct();
        await action('add-product', { list_id: list, product_id: id });
        await action('add-product', { list_id: list, product_id: id, product_amount: 2 });
        assert.deepEqual(await items(list), { [id]: 3 });

        await action('remove-product', { list_id: list, product_id: id });
        assert.deepEqual(await items(list), { [id]: 2 });
        await action('remove-product', { list_id: list, product_id: id, product_amount: 5 });
        assert.deepEqual(await items(list), {});
    });

    test('are removed from the requested list only', { todo: 'RemoveProductFromShoppingList ignores list_id when it looks up the item' }, async () => {
        const
            first = await create('shopping_lists'),
            second = await create('shopping_lists'),
            id = await createProduct();
        await action('add-product', { list_id: first, product_id: id, product_amount: 2 });
        await action('add-product', { list_id: second, product_id: id, product_amount: 2 });
        await action('remove-product', { list_id: second, product_id: id });
        assert.deepEqual([await items(first), await items(second)], [{ [id]: 2 }, { [id]: 1 }]);
    });

    test('need a known product and list', async () => {
        const id = await createProduct();
        await action('add-product', {}, 400);
        await action('add-product', { product_id: 999999 }, 400);
        await action('add-product', { product_id: id, list_id: 999999 }, 400);
        await action('remove-product', {}, 400);
        await action('remove-product', { product_id: id, list_id: 999999 }, 400);
    });
});

describe('automatic additions', () => {
    test('add the missing amount of products below their minimum stock', async () => {
        const
            list = await create('shopping_lists'),
            id = await createProduct({ min_stock_amount: 5 });
        await add(id, 2);
        await action('add-missing-products', { list_id: list });
        assert.equal((await items(list))[id], 3);
        await action('add-missing-products', { list_id: list });
        assert.equal((await items(list))[id], 3);
    });

    for (const [name, dueType] of [['add-overdue-products', 1], ['add-expired-products', 2]]) {
        test(name, async () => {
            const
                list = await create('shopping_lists'),
                due = await createProduct({ due_type: dueType }),
                fresh = await createProduct({ due_type: dueType });
            await add(due, 3, { best_before_date: '2000-01-01' });
            await add(fresh, 3, { best_before_date: '2999-01-01' });
            await action(name, { list_id: list });
            const added = await items(list);
            assert.equal(added[due], 1);
            assert.equal(added[fresh], undefined);
        });
    }
});

describe('list actions', () => {
    async function listWithItems() {
        const
            list = await create('shopping_lists'),
            open = await createProduct(),
            done = await createProduct();
        await action('add-product', { list_id: list, product_id: open, product_amount: 2 });
        await create('shopping_list', { name: undefined, shopping_list_id: list, product_id: done, amount: 1, done: 1 });
        return { list, open, done };
    }

    test('clear only done items, then everything', async () => {
        const { list, open } = await listWithItems();
        await action('clear', { list_id: list, done_only: true });
        assert.deepEqual(await items(list), { [open]: 2 });
        await action('clear', { list_id: list });
        assert.deepEqual(await items(list), {});
    });

    test('copy keeps the items', async () => {
        const
            { list, open, done } = await listWithItems(),
            { created_object_id } = await action('copy', { list_id: list }, 200);
        assert.notEqual(Number(created_object_id), list);
        assert.deepEqual(await items(created_object_id), { [open]: 2, [done]: 1 });
    });

    test('reject an unknown list', async () => {
        await action('clear', { list_id: 999999 }, 400);
        await action('copy', { list_id: 999999 }, 400);
        await action('copy', {}, 400);
        await action('add-missing-products', { list_id: 999999 }, 400);
    });
});
