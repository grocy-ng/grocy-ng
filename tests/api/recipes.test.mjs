// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true and GROCY_LABEL_PRINTER_RUN_SERVER=false
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { add, api, assertStock, create, createProduct, createStockFixtures, quantityUnitId } from './helpers.mjs';

before(createStockFixtures);

async function createRecipe(ingredients, data) {
    const recipe = await create('recipes', data);
    for (const [product, amount] of ingredients) {
        await create('recipes_pos', { name: undefined, recipe_id: recipe, product_id: product, amount, qu_id: quantityUnitId });
    }
    return recipe;
}

const fulfillment = id => api('GET', `/recipes/${id}/fulfillment`);

describe('fulfillment', () => {
    test('reports whether the stock covers the ingredients', async () => {
        const
            product = await createProduct(),
            recipe = await createRecipe([[product, 3]]);
        await add(product, 1);
        assert.equal(Number((await fulfillment(recipe)).need_fulfilled), 0);
        await add(product, 2);
        assert.equal(Number((await fulfillment(recipe)).need_fulfilled), 1);
        const all = await api('GET', '/recipes/fulfillment');
        assert.ok(all.some(row => Number(row.recipe_id) === recipe));
    });

    test('rejects an unknown recipe', async () => {
        await api('GET', '/recipes/999999/fulfillment', undefined, 400);
    });
});

describe('consume', () => {
    test('takes the ingredients from stock and adds the produced product', async () => {
        const
            flour = await createProduct(),
            eggs = await createProduct(),
            cake = await createProduct(),
            recipe = await createRecipe([[flour, 2], [eggs, 3]], { product_id: cake });
        await add(flour, 5);
        await add(eggs, 3);
        await api('POST', `/recipes/${recipe}/consume`);
        await assertStock(flour, 3);
        await assertStock(eggs, 0);
        await assertStock(cake, 1);
    });

    test('takes what is there when an ingredient is short', async () => {
        const
            product = await createProduct(),
            recipe = await createRecipe([[product, 5]]);
        await add(product, 2);
        await api('POST', `/recipes/${recipe}/consume`);
        await assertStock(product, 0);
    });

    test('rejects an unknown recipe', async () => {
        await api('POST', '/recipes/999999/consume', undefined, 400);
    });
});

test('adds missing ingredients to the shopping list, except excluded ones', async () => {
    const
        wanted = await createProduct(),
        excluded = await createProduct(),
        recipe = await createRecipe([[wanted, 4], [excluded, 4]]);
    await add(wanted, 1);
    await api('POST', `/recipes/${recipe}/add-not-fulfilled-products-to-shoppinglist`, { excludedProductIds: [excluded] }, 204);
    const items = await api('GET', '/objects/shopping_list');
    assert.deepEqual(items.filter(i => [wanted, excluded].includes(Number(i.product_id))).map(i => [Number(i.product_id), Number(i.amount)]), [[wanted, 3]]);
});

test('copy duplicates ingredients and included recipes', async () => {
    const
        product = await createProduct(),
        included = await createRecipe([[product, 1]]),
        recipe = await createRecipe([[product, 2]]);
    await create('recipes_nestings', { name: undefined, recipe_id: recipe, includes_recipe_id: included });

    const
        { created_object_id: copy } = await api('POST', `/recipes/${recipe}/copy`, undefined, 200),
        rows = entity => api('GET', `/objects/${entity}?query%5B%5D=recipe_id%3D${copy}`);
    assert.deepEqual((await rows('recipes_pos')).map(r => Number(r.amount)), [2]);
    assert.deepEqual((await rows('recipes_nestings')).map(r => Number(r.includes_recipe_id)), [included]);
    await api('POST', '/recipes/999999/copy', undefined, 400);
});

test('label data', async () => {
    const
        recipe = await createRecipe([]),
        label = await api('GET', `/recipes/${recipe}/printlabel`);
    assert.equal(label.grocycode, `grcy:r:${recipe}`);
});
