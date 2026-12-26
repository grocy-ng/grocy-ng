// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { api, BASE_URL, create, uniqueName, waitForApp } from './helpers.mjs';

before(() => waitForApp());

describe('system', () => {
    test('reports version, time, configuration and translations', async () => {
        assert.ok((await api('GET', '/system/info')).grocy_version.Version);
        const
            now = await api('GET', '/system/time'),
            later = await api('GET', '/system/time?offset=3600');
        assert.ok(later.timestamp - now.timestamp >= 3600);
        await api('GET', '/system/time?offset=abc', undefined, 400);
        assert.equal((await api('GET', '/system/config')).MODE, 'production');
        assert.ok((await api('GET', '/system/db-changed-time')).changed_time);
        assert.ok(await api('GET', '/system/localization-strings'));
    });

    test('accepts missing translation reports', { todo: 'LogMissingLocalization returns nothing outside dev mode, which answers 500' }, async () => {
        await api('POST', '/system/log-missing-localization', { text: 'x' }, 204);
    });

    test('serves the API specification', async () => {
        assert.ok((await api('GET', '/openapi/specification')).paths['/stock']);
    });
});

describe('files', () => {
    const
        path = name => `/files/userfiles/${Buffer.from(name).toString('base64')}`,
        upload = (name, content) => fetch(`${BASE_URL}/api${path(name)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: content
        });

    test('are uploaded, downloaded and deleted', async () => {
        const name = `${uniqueName('file')}.txt`;
        assert.equal((await upload(name, 'hello')).status, 204);
        const download = await fetch(`${BASE_URL}/api${path(name)}`);
        assert.equal(download.status, 200);
        assert.equal(await download.text(), 'hello');

        assert.equal((await upload(name, 'other')).status, 400, 'an existing file is not overwritten');
        await api('DELETE', path(name));
        await api('GET', path(name), undefined, 404);
    });

    test('cannot run script when opened', async () => {
        const name = `${uniqueName('file')}.html`;
        assert.equal((await upload(name, '<!doctype html><script>alert(1)</script>')).status, 204);
        const { headers } = await fetch(`${BASE_URL}/api${path(name)}`);
        assert.match(headers.get('content-disposition'), /^attachment/);
        assert.equal(headers.get('content-security-policy'), 'sandbox');
        assert.equal(headers.get('x-content-type-options'), 'nosniff');
        await api('DELETE', path(name));
    });

    test('reject a file type the group does not take', async () => {
        for (const group of ['equipmentmanuals', 'productpictures', 'recipepictures', 'userpictures']) {
            await api('PUT', `/files/${group}/${Buffer.from('a.html').toString('base64')}`, undefined, 400);
        }
    });

    test('reject an unknown group', async () => {
        await api('GET', `/files/nonsense/${Buffer.from('a.txt').toString('base64')}`, undefined, 404);
        await api('DELETE', `/files/nonsense/${Buffer.from('a.txt').toString('base64')}`, undefined, 400);
    });
});

describe('calendar', () => {
    test('feed lists due tasks', async () => {
        const name = uniqueName('calendar-task');
        await create('tasks', { name, due_date: '2030-01-01' });
        const response = await fetch(`${BASE_URL}/api/calendar/ical`);
        assert.match(response.headers.get('content-type'), /^text\/calendar/);
        // Long lines are folded in iCalendar
        assert.ok((await response.text()).replaceAll('\r\n ', '').includes(name));
    });

    test('sharing link carries a stable secret', async () => {
        const { url } = await api('GET', '/calendar/ical/sharing-link');
        assert.match(url, /\/api\/calendar\/ical\?secret=\w+$/);
        assert.equal((await api('GET', '/calendar/ical/sharing-link')).url, url);
    });
});

test('thermal printing fails without a printer', async () => {
    await api('GET', '/print/shoppinglist/thermal', undefined, 400);
});
