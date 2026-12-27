require('ts-node/register/transpile-only');
const { Inbox, copyChecklist, entryFor, readView, PAGE_SIZE } = require('../src/inbox.ts');
const { scanBuffer } = require('../src/bufferScanner.ts');
const { createMatcher, metadataOf } = require('../core/tasks.ts');
const { ScanSession } = require('../src/searchResults.ts');

const today = '2026-05-12';
const view = { query: '', page: 0, order: 'priority' };
const uri = { fsPath: 'C:\\src\\chat.ts' };
function item(match, line = 1, tag = 'TODO') {
    return entryFor({ uri, line, match, column: 1 }, 'src/chat.ts', () => tag);
}

QUnit.module('Task inbox');
QUnit.test('completed boxes stay visible but do not affect action counters', (assert) => {
    const inbox = new Inbox(
        [
            item('TODO P2 @lin due:2026-05-11', 1),
            item('TODO! @dev due:2026-05-12', 2),
            item('TODO P1 due:2026-05-13', 3),
            item('- [x] P0 due:2001-01-01', 4, '[x]'),
        ],
        today
    );
    const { total, urgent, done, unassigned, overdue, files } = inbox.stats;
    assert.deepEqual(
        { total, urgent, done, unassigned, overdue, files },
        { total: 4, urgent: 2, done: 1, unassigned: 1, overdue: 1, files: 1 }
    );
    assert.deepEqual(
        inbox.select(view).rows.map((r) => r.line),
        [1, 2, 3, 4]
    );
    assert.deepEqual(
        inbox.select({ ...view, query: 'is:urgent is:overdue' }).rows.map((r) => r.line),
        [1, 2, 3]
    );
    assert.deepEqual(inbox.select({ ...view, query: 'is:urgent due:overdue' }).rows, []);
    assert.deepEqual(
        inbox.select({ ...view, query: 'due:today' }).rows.map((r) => r.line),
        [2]
    );
});

QUnit.test('pages are bounded, reset when filtering and omit host objects', (assert) => {
    const inbox = new Inbox(
        Array.from({ length: 4001 }, (_, i) => item('TODO work ' + i, i + 1)),
        today
    );
    const first = inbox.select(view);
    assert.equal(first.rows.length, PAGE_SIZE);
    assert.false('source' in first.rows[0]);
    assert.false('fsPath' in first.rows[0]);
    const last = inbox.select({ ...view, page: 100000 });
    assert.equal(last.page, 100);
    assert.equal(last.rows[0].line, 4001);
    const empty = inbox.select({ ...view, page: 8, query: 'is:overdue' });
    assert.equal(empty.page, 0);
    assert.deepEqual(empty.rows, []);
    assert.equal(inbox.select({ ...view, order: 'file', query: 'text:"work 1234"' }).visible[0].source.line, 1235);
});

QUnit.test('rejects malformed requests and strips extra message fields', (assert) => {
    assert.deepEqual(readView({ ...view, path: 'unknown' }), view);
    for (const value of [
        null,
        {},
        { order: 'fake' },
        { page: 0.2 },
        { page: Infinity },
        { page: -1 },
        { query: 'x'.repeat(501) },
    ])
        assert.strictEqual(readView(value && Object.keys(value).length ? { ...view, ...value } : value), undefined);
});

QUnit.test('same metadata and filters for editor, native scanner and Git', (assert) => {
    const line = 'TODO P10 @lin.dev, #后端。 due:2024-02-29.';
    const entry = item(line);
    assert.deepEqual(metadataOf(line), {
        priority: 'none',
        assignee: 'lin.dev',
        labels: ['后端'],
        dueDate: '2024-02-29',
    });
    assert.ok(createMatcher('owner:@LIN.dev label:后端 path:src/chat -file:test due:overdue', false, today)(entry));
    assert.notOk(createMatcher('owner:LIN.dev', true, today)(entry));
    assert.ok(createMatcher('owner:x owner:lin.dev -label:api -text:bad')(entry));
    assert.notOk(createMatcher('-owner:lin.dev')(entry));
    assert.notOk(createMatcher('is:overdue', false, today)(item('TODO due:2025-02-29')));
    assert.ok(createMatcher('constructor:foo')(item('TODO constructor:foo')));
    assert.equal(metadataOf('TODO? P0').priority, 'P0');
    assert.ok(createMatcher('tag:"[ ]"')(item('- [ ] work', 1, '[ ]')));
});

QUnit.test('line offsets are UTF-16, with CRLF, multiple matches and multi-line context', (assert) => {
    const source = 'no match\r\n中文🦀 // TODO a // TODO b\r\n// TODO c\r\n// continuation';
    const rows = scanBuffer(uri, source, /\/\/ TODO(?: c\r?\n\/\/ continuation)?/g, (s) => s.slice(3));
    assert.deepEqual(
        rows.map((r) => [r.line, r.column]),
        [
            [2, 6],
            [2, 16],
            [3, 1],
        ]
    );
    assert.equal(rows[2].extraLines[0].line, 4);
    assert.equal(rows[2].extraLines[0].match, 'continuation');
    assert.strictEqual(rows[0].match, '中文🦀 // TODO a // TODO b');
});

QUnit.test('debounce is independent per URI and cancelled on rebuild', async (assert) => {
    const session = new ScanSession();
    const events = [];
    const schedule = (key, event) => session.schedule(key, () => events.push(event), 5);
    schedule('a', 1);
    schedule('b', 2);
    schedule('a', 3);
    schedule('c', 4);
    session.forget('c');
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepEqual(events, [2, 3]);
    schedule('c', 5);
    session.start('changed');
    await new Promise((resolve) => setTimeout(resolve, 15));
    assert.deepEqual(events, [2, 3]);
});

QUnit.test('copying Markdown preserves checked state, escapes text and includes locations', (assert) => {
    assert.equal(
        copyChecklist([item('- [x] fix <ui>', 2, '[x]'), item('1) [ ] review', 3, '[ ]')]),
        '- [x] fix \\<ui\\> — src/chat.ts:2\n- [ ] review — src/chat.ts:3'
    );
});
