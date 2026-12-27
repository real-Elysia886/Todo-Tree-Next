import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, renameSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { Marks } from '../src/marks/service.js';
import { session, type Input, type Policy } from '../src/marks/model.js';
import { connect, dataFile, readQueue } from '../../core/markReader.js';
import { revision } from '../../core/markLocation.js';
import { serve } from '../src/marks/http.js';

const cfg: Policy = { workspace: { mode: 'strict' }, agents: [], snapshots: false };
const input: Input = { file: 'test.ts', line: 1, kind: 'uncertain', reason: 'Check replay', verification: 'Retry it' };
const create = { action: 'create' as const, input };
const actor = (id: string) =>
    session('Same tool', { TODO_TREE_AGENT: 'Agent', TODO_TREE_CONVERSATION_ID: id, TODO_TREE_MODEL: 'fixture' });
const a = actor('test-conversation-one'),
    b = actor('test-conversation-two');
const contents = 'run();\nretry();\n';
let base: string, root: string, file: string, m: Marks;
const git = (...args: string[]) =>
    execFileSync(
        'git',
        ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false', ...args],
        { cwd: root, windowsHide: true, stdio: 'pipe' }
    );
beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'ttn-reliability-')));
    root = join(base, 'project');
    mkdirSync(root);
    file = join(root, 'test.ts');
    writeFileSync(file, contents);
    vi.stubEnv('TODO_TREE_MARK_HOME', join(base, 'private'));
    m = new Marks(root);
});
afterEach(() => {
    m.close();
    vi.unstubAllEnvs();
    rmSync(base, { force: true, recursive: true, maxRetries: 5 });
});
async function createMark(extra: Partial<Input> = {}) {
    const r = await m.request(a, 'mcp', { ...create, input: { ...input, ...extra } }, async () => true);
    if (r.status !== 'created') throw Error(r.status);
    return r.mark;
}
describe('workspace ownership and migration', () => {
    it('invalidates live connections on path replacement, separates same names and restores the original folder', async () => {
        m.store.configure(cfg);
        await createMark();
        renameSync(root, join(base, 'old'));
        mkdirSync(root);
        writeFileSync(file, contents);
        expect(() => m.list({})).toThrow('Workspace changed');
        expect(() => m.store.configure(cfg)).toThrow('Workspace changed');
        expect(readQueue(root)).toEqual([]);
        const replacement = new Marks(root);
        try {
            expect(replacement.policy(a).mode).toBe('manual');
            expect(replacement.list({}).total).toBe(0);
        } finally {
            replacement.close();
        }
        renameSync(root, join(base, 'other'));
        renameSync(join(base, 'old'), root);
        expect(m.list({}).total).toBe(1);
        expect(m.policy(a).mode).toBe('strict');
    });
    it('keeps identity on checkout and fetch, separates worktrees and detects a new Git directory', async () => {
        expect(revision(root)).toEqual({});
        git('init', '-q', '-b', 'main');
        m.close();
        m = new Marks(root);
        git('add', '.');
        git('commit', '-qm', 'base');
        const nested = join(root, 'src');
        mkdirSync(nested);
        const commit = git('rev-parse', 'HEAD').toString().trim();
        expect(revision(nested)).toEqual({ branch: 'main', commit });
        m.store.configure(cfg);
        await createMark();
        git('checkout', '-qb', 'next');
        git('fetch', '-q', '.', 'main');
        expect(m.policy(a).mode).toBe('strict');
        const second = join(base, 'sibling', 'project');
        mkdirSync(join(base, 'sibling'));
        git('worktree', 'add', '-q', '--detach', second, 'main');
        expect(revision(second)).toEqual({ branch: undefined, commit });
        const sibling = new Marks(second);
        try {
            expect(sibling.policy(a).mode).toBe('manual');
            expect(sibling.list({}).total).toBe(0);
        } finally {
            sibling.close();
        }
        renameSync(join(root, '.git'), join(base, 'old-git'));
        git('init', '-q', '-b', 'new');
        expect(() => m.policy(a)).toThrow('Workspace changed');
        expect(readQueue(root)).toEqual([]);
    }, 20000);
    it.each([1, 2])('copies v%i marks with history but never grants, policy or old verification', async (version) => {
        const mark = await createMark();
        const prev = m.store.get(mark.id);
        prev.status = 'review';
        prev.history.push({ ...prev.history[0], action: 'resolve', note: 'old verification' });
        const legacy = dataFile(root, 'legacy'),
            db = connect(legacy, false);
        try {
            db.exec(
                'CREATE TABLE marks(id TEXT PRIMARY KEY,data TEXT,fingerprint TEXT); CREATE TABLE config(id INTEGER PRIMARY KEY,data TEXT);CREATE TABLE grants(id TEXT PRIMARY KEY,expires INTEGER); PRAGMA user_version=' +
                    version
            );
            db.prepare('INSERT INTO marks VALUES(?,?,?)').run(mark.id, JSON.stringify(prev), 'old-key');
            db.prepare('INSERT INTO config VALUES(1,?)').run(JSON.stringify(cfg));
            db.prepare('INSERT INTO grants VALUES(?,?)').run('a'.repeat(24), Date.now() + 300000);
        } finally {
            db.close();
        }
        m.store.forget(mark.id, 1);
        const backup = readFileSync(legacy);
        expect(m.list({}).total).toBe(0);
        expect(readQueue(root)).toEqual([]);
        expect(m.store.importHistory().imported).toBe(1);
        expect(m.get(mark.id).status).toBe('open');
        expect(m.handoff(mark.id)).not.toContain('old verification');
        expect(m.store.get(mark.id).history[1].note).toBe('old verification');
        expect(m.policy(a).mode).toBe('manual');
        expect(m.store.consume('a'.repeat(24))).toBe(false);
        expect(() => m.store.importHistory()).toThrow('empty workspace');
        expect(readFileSync(legacy)).toEqual(backup);
        expect(readFileSync(file, 'utf8')).toBe(contents);
    });
    it('allows an explicit copy after a move, rolling back incomplete imports', async () => {
        const source = basename(dataFile(root), '.sqlite');
        await createMark();
        m.store.configure(cfg);
        const target = join(base, 'moved');
        renameSync(root, target);
        m.close();
        m = new Marks(target);
        const old = connect(dataFile(target, source), false);
        try {
            old.prepare('INSERT INTO marks VALUES (?,?,?,?,?)').run('invalid', 'bad', 'open', '0', '{}');
        } finally {
            old.close();
        }
        expect(() => m.store.importHistory(source)).toThrow('Incomplete');
        expect(m.list({}).total).toBe(0);
        const restored = connect(dataFile(target, source), false);
        try {
            restored.exec("DELETE FROM marks WHERE id='invalid'");
        } finally {
            restored.close();
        }
        expect(m.store.importHistory(source).imported).toBe(1);
        expect(m.policy(a).mode).toBe('manual');
        expect(m.list({}).total).toBe(1);
    });
});

describe('authorization and handoff', () => {
    it('never follows surviving braces, a transferred return value or an unproven legacy selection', async () => {
        const code = 'function cat(){\n  return true;\n}\nfunction dog(){\n  return false;\n}\n';
        writeFileSync(file, code);
        const ret = await createMark({ line: 2 }),
            brace = await createMark({ line: 3 });
        const legacy = m.store.get(ret.id);
        delete legacy.anchor.repeated;
        const extra = await createMark({ line: 2, reason: 'Old store' });
        m.store.write(() => m.store.put({ ...m.store.get(extra.id), anchor: legacy.anchor }));
        writeFileSync(file, '// header\n' + code);
        expect(m.get(ret.id).location.range?.line).toBe(3);
        expect(m.get(brace.id).location.range).toBeUndefined();
        expect(m.get(extra.id).location.state).toBe('ambiguous');
        writeFileSync(file, code.replace('cat', 'other'));
        expect(m.get(ret.id).location.state).toBe('ambiguous');
        expect(m.get(ret.id).location.lines).toBeUndefined();
        m.review({ id: ret.id, version: 1, action: 'reanchor', range: { file: input.file, line: 5 } });
        expect(m.get(ret.id).location.range?.line).toBe(5);
        expect(m.get(ret.id).history?.at(-1)?.previous?.line).toBe(2);
    });
    it('two independent connections keep both reports while parallel retries stay idempotent', async () => {
        m.store.configure(cfg);
        const peer = new Marks(root);
        try {
            const [first, second] = await Promise.all([m.request(a, 'mcp', create), peer.request(b, 'mcp', create)]);
            expect([first.status, second.status].sort()).toEqual(['created', 'duplicate']);
            await Promise.all([peer.request(a, 'mcp', create), m.request(b, 'mcp', create)]);
            const records = peer.store.list().items;
            expect(records).toHaveLength(1);
            expect(records[0].version).toBe(2);
            expect(records[0].history.map((e) => e.actor.conversation.id)).toEqual([
                a.conversation.id,
                b.conversation.id,
            ]);
        } finally {
            peer.close();
        }
    });
    it.each(['create', 'update', 'resolve'] as const)(
        'consumes a queued %s once, checking the full source and version',
        async (action) => {
            const mark = action === 'create' ? undefined : await createMark();
            const op =
                action === 'create' ? create : { action, input: { id: mark!.id, version: 1, note: 'Check result' } };
            const before = await m.request(a, 'mcp', op, 'queue');
            if (before.status !== 'approval_required') throw Error();
            m.store.approve(before.requestId);
            writeFileSync(file, contents + 'extra();\n');
            const next = await m.request(a, 'mcp', op, 'queue');
            if (next.status !== 'approval_required') throw Error();
            expect(next.requestId).not.toBe(before.requestId);
            m.store.approve(next.requestId);
            const saved = await m.request(a, 'mcp', op);
            expect(saved.status).toBe(mark ? 'updated' : 'created');
            if (mark) await expect(m.request(a, 'mcp', op)).rejects.toThrow('Stale');
            else expect((await m.request(a, 'mcp', op)).status).toBe('approval_required');
            expect(m.store.list().items[0].version).toBe(mark ? 2 : 1);
            expect(m.store.pending()).toHaveLength(0);
        }
    );
    it('distinguishes same-name approvals without exposing private IDs', async () => {
        const first = await m.request(a, 'mcp', create, 'queue'),
            second = await m.request(b, 'mcp', create, 'queue');
        if (first.status !== 'approval_required' || second.status !== 'approval_required') throw Error();
        expect(first.sessionRef).not.toBe(second.sessionRef);
        for (const item of [first, second]) {
            expect(item.message).toContain(item.sessionRef);
            expect(item.message).toContain('fixture');
            expect(m.store.pending().find((p) => p.requestId === item.requestId)?.message).toBe(item.message);
        }
        expect(JSON.stringify(m.store.pending())).not.toContain('test-conversation-');
        m.store.approve(first.requestId);
        expect((await m.request(b, 'mcp', create)).status).toBe('approval_required');
        expect((await m.request(a, 'mcp', create)).status).toBe('created');
        expect((await m.request(a, 'mcp', create)).status).toBe('approval_required');
        await expect(m.request(session(undefined, {}), 'cli', create, 'queue')).rejects.toThrow(
            'TODO_TREE_CONVERSATION_ID'
        );
    });
    it.each(['update', 'resolve'] as const)(
        'rechecks %s during an interactive prompt and after deletion or concurrent edits',
        async (action) => {
            const { id, version } = await createMark();
            const op = { action, input: { id, version, note: 'tested' } };
            await expect(
                m.request(a, 'mcp', op, async () => {
                    writeFileSync(file, contents + '// changed\n');
                    return true;
                })
            ).rejects.toThrow('changed');
            await expect(
                m.request(a, 'mcp', op, async () => {
                    rmSync(file);
                    return true;
                })
            ).rejects.toThrow('Source');
            writeFileSync(file, contents);
            await expect(
                m.request(a, 'mcp', op, async () => {
                    writeFileSync(file, contents + contents);
                    return true;
                })
            ).rejects.toThrow('Source');
            writeFileSync(file, contents);
            await expect(
                m.request(a, 'mcp', op, async () => {
                    m.review({ id, version, action: 'note', note: 'other edit' });
                    return true;
                })
            ).rejects.toThrow('Stale');
            expect(m.get(id).status).toBe('open');
            expect(m.get(id).version).toBe(2);
        }
    );
    it('invalidates evidence after any source change and keeps reopened history separate', async () => {
        const { id, version } = await createMark();
        m.store.configure(cfg);
        await m.request(a, 'mcp', { action: 'resolve', input: { id, version, note: 'Ran fixture' } });
        expect(m.get(id).currentEvidence).toBeTruthy();
        writeFileSync(file, contents + '// unrelated\n');
        expect(m.get(id).currentEvidence).toBeUndefined();
        expect(m.handoff(id)).not.toContain('Ran fixture');
        expect(() => m.review({ id, version: 2, action: 'resolve' })).toThrow('expired');
        m.review({ id, version: 2, action: 'reopen' });
        writeFileSync(file, contents);
        expect(m.handoff(id)).not.toContain('Ran fixture');
        expect(m.get(id).history?.[1].note).toBe('Ran fixture');
    });
    it('deduplicates retries and moves, preserves reports, and links a recurrence without reopening a dismissed record', async () => {
        m.store.configure(cfg);
        const { id } = await createMark();
        const report = { ...create, input: { ...input, verification: 'Replay on slow path' } };
        for (let i = 0; i < 2; i++) expect((await m.request(b, 'mcp', report)).status).toBe('duplicate');
        writeFileSync(file, '// moved\n' + contents);
        const moved = { ...report, input: { ...report.input, line: 2 } };
        expect((await m.request(b, 'mcp', moved)).status).toBe('duplicate');
        expect(m.list({}).total).toBe(1);
        expect(m.get(id).history).toHaveLength(2);
        expect(m.get(id).history?.[1].verification).toBe(report.input.verification);
        expect(m.store.list({ search: b.conversation.id }, true).total).toBe(1);
        expect(m.list({ search: b.conversation.id }).total).toBe(0);
        m.review({ id, version: 2, action: 'resolve' });
        const next = await createMark({ line: 2 });
        expect(next.recurrenceOf).toBe(id);
        expect(() => m.review({ id, version: 3, action: 'reopen' })).toThrow('duplicate');
        m.review({ id: next.id, version: 1, action: 'dismiss' });
        const ignored = await m.request(b, 'mcp', moved);
        if (ignored.status !== 'duplicate') throw Error(ignored.status);
        expect(ignored.mark.status).toBe('dismissed');
        expect(m.list({ status: 'open' }).total).toBe(0);
    });
    it.each([
        [true, true],
        [false, true],
        [true, false],
        [false, false],
    ])('independent saved snapshots %s and client selection %s', async (snapshots, preview) => {
        m.store.configure({ ...cfg, snapshots, preview });
        writeFileSync(file, 'hidden🎯run();other();\nretry();later();');
        const first = await createMark({ column: 9, endColumn: 15 });
        const second = await createMark({ column: 9, endLine: 2, endColumn: 9 });
        expect(m.get(first.id).location.lines).toEqual(preview ? ['run();'] : undefined);
        expect(m.get(second.id).location.lines).toEqual(preview ? ['run();other();', 'retry();'] : undefined);
        expect(Boolean(m.store.get(first.id).snapshot)).toBe(snapshots);
        expect(JSON.stringify(m.get(first.id))).not.toMatch(/hidden|other\(\)|test-conversation|sourceHash/);
        expect(JSON.stringify([m.list({}), m.handoff(second.id)])).not.toMatch(/run\(\)|later\(\)/);
        await expect(createMark({ column: 8 })).rejects.toThrow('UTF-16');
    });
    it('saves and clears thirty multibyte restrictions, rejects stale revisions including ABA', async () => {
        const server = await serve(m),
            url = new URL(server.url);
        const post = (expected: number, policy: Policy) =>
            fetch(url.origin + '/api/policy', {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    origin: url.origin,
                    'X-Todo-Session': url.hash.slice(1),
                },
                body: JSON.stringify({ expected, policy }),
            });
        const agents: Policy['agents'] = Array.from({ length: 30 }, (_, i) => ({
            agent: '审'.repeat(98) + i,
            selection: { mode: 'custom', kinds: ['critical', 'uncertain', 'assumption', 'workaround', 'unverified'] },
        }));
        try {
            expect((await post(0, { ...cfg, agents })).ok).toBe(true);
            expect((await post(1, { ...cfg, agents, workspace: { mode: 'manual' } })).ok).toBe(true);
            expect((await post(2, { ...cfg, agents, workspace: { mode: 'off' } })).ok).toBe(true);
            expect((await post(3, { ...cfg, agents: [], workspace: { mode: 'manual' } })).ok).toBe(true);
            expect((await post(0, cfg)).status).toBe(400);
            expect(m.store.policy().agents).toEqual([]);
        } finally {
            server.close();
        }
    });
});
