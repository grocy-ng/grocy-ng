// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true and GROCY_LABEL_PRINTER_RUN_SERVER=false
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { api, create, waitForApp } from './helpers.mjs';

before(() => waitForApp());

describe('battery', () => {
    test('charge cycles set the next charge date and can be undone', async () => {
        const
            battery = await create('batteries', { charge_interval_days: 10 }),
            details = () => api('GET', `/batteries/${battery}`);
        await api('POST', `/batteries/${battery}/charge`, { tracked_time: '2030-01-01 12:00:00' }, 200);
        const cycle = await api('POST', `/batteries/${battery}/charge`, { tracked_time: '2030-02-01 12:00:00' }, 200);
        assert.equal((await details()).charge_cycles_count, 2);
        assert.equal((await details()).next_estimated_charge_time, '2030-02-11 12:00:00');

        await api('POST', `/batteries/charge-cycles/${cycle.id}/undo`);
        assert.equal((await details()).charge_cycles_count, 1);
        assert.equal((await details()).last_charged, '2030-01-01 12:00:00');
        assert.equal((await details()).next_estimated_charge_time, '2030-01-11 12:00:00');
        await api('POST', `/batteries/charge-cycles/${cycle.id}/undo`, undefined, 400);
    });

    test('is listed with label data', async () => {
        const
            battery = await create('batteries'),
            current = await api('GET', '/batteries');
        assert.ok(current.some(row => Number(row.battery_id) === battery));
        assert.equal((await api('GET', `/batteries/${battery}/printlabel`)).grocycode, `grcy:b:${battery}`);
    });

    test('rejects an unknown battery', async () => {
        await api('GET', '/batteries/999999', undefined, 400);
        await api('POST', '/batteries/999999/charge', {}, 400);
    });
});

describe('task', () => {
    test('is completed and undone', async () => {
        const
            category = await create('task_categories'),
            task = await create('tasks', { category_id: category }),
            current = async () => (await api('GET', '/tasks')).find(row => Number(row.id) === task);
        assert.equal((await current()).category.id, category);

        await api('POST', `/tasks/${task}/complete`, { done_time: '2030-01-01 12:00:00' }, 204);
        assert.equal(await current(), undefined);
        assert.equal((await api('GET', `/objects/tasks/${task}`)).done_timestamp, '2030-01-01 12:00:00');

        await api('POST', `/tasks/${task}/undo`);
        assert.ok(await current());
    });

    test('rejects an unknown task', async () => {
        await api('POST', '/tasks/999999/complete', {}, 400);
        await api('POST', '/tasks/999999/undo', undefined, 400);
    });
});
