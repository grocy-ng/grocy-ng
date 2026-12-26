// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { api, create, uniqueName, waitForApp } from './helpers.mjs';

before(() => waitForApp());

describe('generic entity', () => {
    test('is created, read, filtered, edited and deleted', async () => {
        const
            name = uniqueName('location'),
            id = await create('locations', { name });
        assert.equal((await api('GET', `/objects/locations/${id}`)).name, name);

        await api('PUT', `/objects/locations/${id}`, { description: 'edited' }, 204);
        const found = await api('GET', `/objects/locations?query%5B%5D=name%3D${name}`);
        assert.deepEqual(found.map(row => [row.id, row.description]), [[id, 'edited']]);

        await api('DELETE', `/objects/locations/${id}`);
        await api('GET', `/objects/locations/${id}`, undefined, 404);
    });

    test('list supports order, limit and offset', async () => {
        const prefix = uniqueName('ordered');
        for (const suffix of ['b', 'c', 'a']) await create('locations', { name: `${prefix}-${suffix}` });
        const rows = await api('GET', `/objects/locations?query%5B%5D=name~${prefix}&order=name:desc&limit=2&offset=1`);
        assert.deepEqual(rows.map(row => row.name), [`${prefix}-b`, `${prefix}-a`]);
    });

    test('rejects bad input', async () => {
        await api('POST', '/objects/locations', { description: 'no name' }, 400);
        await api('PUT', '/objects/locations/999999', { name: 'x' }, 400);
        await api('DELETE', '/objects/locations/999999', undefined, 400);
    });

    test('rejects a sort column that is not a field name', async () => {
        await api('GET', '/objects/locations?order=name%60:asc', undefined, 400);
        await api('GET', '/objects/locations?order=name:sideways', undefined, 400);
    });

    test('rejects a malformed filter', { todo: 'FilterData answers 500 for an unparsable query' }, async () => {
        await api('GET', '/objects/locations?query%5B%5D=nonsense', undefined, 400);
    });

    test('rejects an empty body', { todo: 'AddObject answers 200 with created_object_id 0 and saves nothing' }, async () => {
        await api('POST', '/objects/locations', {}, 400);
    });

    test('rejects entities that are not exposed or not writable', async () => {
        await api('GET', '/objects/users', undefined, 400);
        await api('POST', '/objects/users', { username: 'x' }, 400);
        await api('GET', '/objects/api_keys', undefined, 400);
        await api('POST', '/objects/stock_log', { product_id: 1 }, 400);
        await api('DELETE', '/objects/stock_log/1', undefined, 400);
    });
});

describe('userfields', () => {
    test('store values on an object', async () => {
        const name = `field${Date.now()}`;
        await create('userfields', { entity: 'locations', name, caption: 'Field', type: 'text-single-line' });
        const id = await create('locations');

        await api('PUT', `/userfields/locations/${id}`, { [name]: 'first' }, 204);
        await api('PUT', `/userfields/locations/${id}`, { [name]: 'second' }, 204);
        assert.equal((await api('GET', `/userfields/locations/${id}`))[name], 'second');
        assert.equal((await api('GET', `/objects/locations/${id}`)).userfields[name], 'second');

        await api('PUT', `/userfields/locations/${id}`, { unknown: 'x' }, 400);
        await api('GET', `/userfields/nonsense/${id}`, undefined, 400);
    });

    test('work on user entities', async () => {
        const
            entity = `entity${Date.now()}`,
            userentity = await create('userentities', { name: entity, caption: 'Entity' });
        await create('userfields', { entity: `userentity-${entity}`, name: 'title', caption: 'Title', type: 'text-single-line' });
        const object = await create('userobjects', { name: undefined, userentity_id: userentity });
        await api('PUT', `/userfields/userentity-${entity}/${object}`, { title: 'hello' }, 204);
        assert.deepEqual(await api('GET', `/userfields/userentity-${entity}/${object}`), { title: 'hello' });
    });
});
