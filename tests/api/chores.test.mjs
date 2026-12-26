// Run against a fresh, disposable instance started with GROCY_DISABLE_AUTH=true and GROCY_LABEL_PRINTER_RUN_SERVER=false
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { add, api, assertStock, create, createProduct, createStockFixtures, uniqueName } from './helpers.mjs';

let currentUserId, otherUserId;

before(async () => {
    await createStockFixtures();
    currentUserId = Number((await api('GET', '/user'))[0].id);
    const username = uniqueName('chore-user');
    await api('POST', '/users', { username, first_name: 'zz', last_name: 'zz', password: 'password', picture_file_name: null }, 204);
    otherUserId = Number((await api('GET', '/users')).find(u => u.username === username).id);
});

const
    createChore = data => create('chores', { period_type: 'daily', period_days: 1, period_interval: 1, start_date: '2030-01-01 08:00:00', ...data }),
    execute = (chore, body = {}, status = 200) => api('POST', `/chores/${chore}/execute`, body, status),
    details = chore => api('GET', `/chores/${chore}`);

describe('next execution date', () => {
    for (const [name, data, expected] of [
        ['daily', { period_type: 'daily', period_interval: 3 }, '2030-01-04 08:00:00'],
        ['weekly', { period_type: 'weekly', period_config: 'monday' }, '2030-01-07 08:00:00'],
        ['monthly', { period_type: 'monthly', period_days: 15 }, '2030-02-15 00:00:00'],
        ['yearly', { period_type: 'yearly' }, '2031-01-01 08:00:00']
    ]) {
        test(`of a ${name} chore`, async () => {
            const chore = await createChore(data);
            await execute(chore, { tracked_time: '2030-01-01 08:00:00' });
            assert.equal((await details(chore)).next_estimated_execution_time, expected);
        });
    }

    test('is empty for a manual chore, which also cannot be skipped', async () => {
        const chore = await createChore({ period_type: 'manually' });
        await execute(chore);
        assert.equal((await details(chore)).next_estimated_execution_time, null);
        await execute(chore, { skipped: true }, 400);
    });
});

describe('execution', () => {
    test('is recorded and can be undone', async () => {
        const
            chore = await createChore(),
            log = await execute(chore, { tracked_time: '2030-03-01 10:00:00' });
        assert.equal((await details(chore)).tracked_count, 1);
        assert.equal((await details(chore)).last_tracked, '2030-03-01 10:00:00');

        await api('POST', `/chores/executions/${log.id}/undo`);
        assert.equal((await details(chore)).tracked_count, 0);
        await api('POST', `/chores/executions/${log.id}/undo`, undefined, 400);
    });

    test('can be skipped without counting it as done', async () => {
        const
            chore = await createChore(),
            log = await execute(chore, { skipped: true });
        assert.equal(Number(log.skipped), 1);
        assert.equal((await details(chore)).tracked_count, 0);
    });

    test('of a date-only chore drops the time', async () => {
        const
            chore = await createChore({ track_date_only: 1 }),
            log = await execute(chore, { tracked_time: '2030-03-01 10:00:00' });
        assert.equal(log.tracked_time, '2030-03-01 00:00:00');
    });

    test('consumes the configured product and fails without enough stock', async () => {
        const
            product = await createProduct(),
            chore = await createChore({ consume_product_on_execution: 1, product_id: product, product_amount: 2 });
        await add(product, 3);
        await execute(chore);
        await assertStock(product, 1);
        await execute(chore, {}, 400);
        await assertStock(product, 1);
    });

    test('rejects an unknown chore or user', async () => {
        await execute(999999, {}, 400);
        await execute(await createChore(), { done_by: 999999 }, 400);
        await api('GET', '/chores/999999', undefined, 400);
    });
});

describe('assignment', () => {
    const
        assignedTo = async chore => Number((await details(chore)).next_execution_assigned_user?.id ?? 0),
        assigned = type => createChore({ assignment_type: type, assignment_config: `${currentUserId},${otherUserId}` });

    test('alternates in alphabetical order', async () => {
        const chore = await assigned('in-alphabetical-order');
        await execute(chore, { done_by: currentUserId, tracked_time: '2030-01-01 08:00:00' });
        assert.equal(await assignedTo(chore), otherUserId);
        await execute(chore, { done_by: otherUserId, tracked_time: '2030-01-02 08:00:00' });
        assert.equal(await assignedTo(chore), currentUserId);
    });

    test('goes to whoever did it least', async () => {
        const chore = await assigned('who-least-did-first');
        await execute(chore, { done_by: currentUserId });
        assert.equal(await assignedTo(chore), otherUserId);
    });

    test('random picks one of the assigned users', async () => {
        const chore = await assigned('random');
        await execute(chore);
        assert.ok([currentUserId, otherUserId].includes(await assignedTo(chore)));
    });

    test('is calculated on request', async () => {
        const chore = await createChore({ assignment_type: 'random', assignment_config: String(otherUserId) });
        assert.equal(await assignedTo(chore), 0);
        await api('POST', '/chores/executions/calculate-next-assignments', { chore_id: chore }, 204);
        assert.equal(await assignedTo(chore), otherUserId);
        await api('POST', '/chores/executions/calculate-next-assignments', { chore_id: 999999 }, 400);
    });
});

describe('merge', () => {
    test('moves the history to the kept chore', async () => {
        const
            keep = await createChore(),
            remove = await createChore();
        await execute(keep);
        await execute(remove);
        await api('POST', `/chores/${keep}/merge/${remove}`);
        assert.equal((await details(keep)).tracked_count, 2);
        await api('GET', `/chores/${remove}`, undefined, 400);
    });

    test('rejects the same or an unknown chore', async () => {
        const chore = await createChore();
        await api('POST', `/chores/${chore}/merge/${chore}`, undefined, 400);
        await api('POST', `/chores/${chore}/merge/999999`, undefined, 400);
        await api('POST', `/chores/abc/merge/${chore}`, undefined, 400);
        await details(chore);
    });
});

test('current chores and label data', async () => {
    const
        chore = await createChore(),
        current = await api('GET', '/chores');
    assert.ok(current.some(row => Number(row.chore_id) === chore));
    assert.equal((await api('GET', `/chores/${chore}/printlabel`)).grocycode, `grcy:c:${chore}`);
});
