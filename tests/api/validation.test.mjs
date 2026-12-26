import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { BASE_URL, api, create, uniqueName, waitForApp } from './helpers.mjs';

const
    rejects = async (method, path, body) => {
        const response = await fetch(`${BASE_URL}/api${path}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body
        });
        const text = await response.text();
        assert.equal(response.status, 400, `${method} ${path} ${body}: ${text}`);
        assert.doesNotMatch(JSON.parse(text).error_message, /SQLSTATE|Grocy\\|\(\)|\.php/, `${method} ${path} ${body}`);
    };

describe('input validation', () => {
    before(() => waitForApp());

    test('rejects a missing or scalar body', async () => {
        for (const path of [
            '/stock/shoppinglist/add-expired-products',
            '/stock/shoppinglist/add-overdue-products',
            '/stock/shoppinglist/add-missing-products',
            '/stock/shoppinglist/add-product',
            '/stock/shoppinglist/remove-product',
            '/stock/shoppinglist/clear',
            '/stock/shoppinglist/copy',
            '/stock/products/1/add',
            '/chores/1/execute',
            '/chores/executions/calculate-next-assignments',
            '/batteries/1/charge',
            '/tasks/1/complete',
            '/users/1/permissions'
        ]) for (const body of [undefined, '8', '"text"']) await rejects('POST', path, body);
        await rejects('PUT', '/users/1', '8');
        await rejects('PUT', '/user/settings/test', '8');
    });

    test('rejects missing required fields', async () => {
        await rejects('POST', '/users', JSON.stringify({ first_name: 'John' }));
        await rejects('POST', '/users', JSON.stringify({ username: uniqueName('user') }));
        await rejects('PUT', '/users/1', '{}');
        await rejects('POST', '/users/1/permissions', '{}');
        await rejects('PUT', '/users/1/permissions', '{}');
        await rejects('PUT', '/user/settings/test', '{}');
        await rejects('POST', '/objects/locations', JSON.stringify({ description: 'no name' }));
    });

    test('rejects values of the wrong type', async () => {
        const productId = await create('products', { location_id: await create('locations'), qu_id_stock: 1, qu_id_purchase: 1 });
        await rejects('POST', `/stock/products/${productId}/add`, JSON.stringify({ amount: 'many' }));
        await rejects('GET', '/stock/products/abc');
        await rejects('GET', '/objects/locations?order%5B%5D=name');
        await rejects('GET', '/objects/locations?query=name');
    });

    test('rejects entries of an unknown location', () => rejects('GET', '/stock/locations/999999/entries'));

    test('rejects unknown fields and duplicates', async () => {
        for (const path of ['/objects/products', '/tasks', '/chores', '/batteries', '/users', `/stock/products/1/entries`]) {
            await rejects('GET', `${path}?order=nope`);
            await rejects('GET', `${path}?query%5B%5D=nope%3D1`);
            await rejects('GET', `${path}?query%5B%5D=garbage`);
        }
        await rejects('POST', '/objects/locations', JSON.stringify({ name: uniqueName('location'), nope: 1 }));
        const name = uniqueName('location');
        await api('POST', '/objects/locations', { name }, 200);
        await rejects('POST', '/objects/locations', JSON.stringify({ name }));
    });
});

describe('HTML sanitization', () => {
    before(() => waitForApp());

    const store = async description => {
        const id = await create('locations', { description });
        return (await api('GET', `/objects/locations/${id}`)).description;
    };

    test('does not rebuild markup from entities', async () => {
        for (const description of [
            '&lt;img src=x onerror="alert(1)"&gt;',
            '&amp;lt;img src=x onerror="alert(1)"&amp;gt;',
            '&lt;svg/onload=alert(1)&gt;'
        ]) assert.doesNotMatch(await store(description), /<(img|svg)[^>]*on/, JSON.stringify(description));
    });

    test('keeps entities inside link targets', async () => {
        for (const description of [
            '<a href="javascript&amp;colon;alert(1)">x</a>',
            '<a href="&amp;#106;avascript:alert(1)">x</a>'
        ]) assert.doesNotMatch(await store(description), /href="(javascript&colon;|&#106;)/);
    });

    test('keeps special characters in text', async () => {
        for (const text of ['M&M', 'a < 5 > 3', '<= 2 <- x', '<p>Ben & Jerry</p>']) assert.equal(await store(text), text);
    });

    test('does not leave a bare "<" that a following value could turn into a tag', async () => {
        assert.equal(await store('a &lt;'), 'a &lt;');
    });
});
