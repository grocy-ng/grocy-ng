// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { api, uniqueName, waitForApp } from './helpers.mjs';

before(() => waitForApp());

const
    userData = username => ({ username, first_name: 'First', last_name: 'Last', password: 'password', picture_file_name: null }),
    findUser = async username => (await api('GET', '/users')).find(user => user.username === username);

describe('user', () => {
    test('is created, edited and deleted', async () => {
        const username = uniqueName('user');
        await api('POST', '/users', userData(username), 204);
        const { id } = await findUser(username);
        assert.equal((await findUser(username)).password, undefined);

        await api('PUT', `/users/${id}`, { ...userData(username), first_name: 'Edited' }, 204);
        assert.equal((await findUser(username)).first_name, 'Edited');

        await api('DELETE', `/users/${id}`);
        assert.equal(await findUser(username), undefined);
    });

    test('needs a unique username', async () => {
        const username = uniqueName('duplicate');
        await api('POST', '/users', userData(username), 204);
        await api('POST', '/users', userData(username), 400);
    });

    test('permissions are listed, added and replaced', async () => {
        const username = uniqueName('permissions');
        await api('POST', '/users', userData(username), 204);
        const
            { id } = await findUser(username),
            hierarchy = await api('GET', '/objects/permission_hierarchy'),
            permission = name => Number(hierarchy.find(p => p.name === name).id),
            granted = async () => (await api('GET', `/users/${id}/permissions`)).map(p => Number(p.permission_id)).sort((a, b) => a - b);

        await api('PUT', `/users/${id}/permissions`, { permissions: [] }, 204);
        assert.deepEqual(await granted(), []);
        await api('PUT', `/users/${id}/permissions`, { permissions: [permission('STOCK')] }, 204);
        await api('POST', `/users/${id}/permissions`, { permission_id: permission('CHORES') }, 204);
        assert.deepEqual(await granted(), [permission('STOCK'), permission('CHORES')].sort((a, b) => a - b));
    });

    test('deleting an unknown user is rejected', { todo: 'DeleteUser calls delete() on a missing row, which answers 500' }, async () => {
        await api('DELETE', '/users/999999', undefined, 400);
    });

    test('editing an unknown user is rejected', async () => {
        await api('PUT', '/users/999999', userData(uniqueName('ghost')), 400);
    });
});

describe('current user', () => {
    test('is returned', async () => {
        assert.equal((await api('GET', '/user')).length, 1);
    });

    test('settings are saved, listed and reset', async () => {
        const key = uniqueName('setting');
        await api('PUT', `/user/settings/${key}`, { value: 'abc' }, 204);
        assert.equal((await api('GET', `/user/settings/${key}`)).value, 'abc');
        assert.equal((await api('GET', '/user/settings'))[key], 'abc');
        await api('DELETE', `/user/settings/${key}`);
        assert.equal((await api('GET', `/user/settings/${key}`)).value, null);
    });
});
