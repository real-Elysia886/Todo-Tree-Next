import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync, symlinkSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Marks } from '../src/marks/service.js';
import { session, policySchema, type Input } from '../src/marks/model.js';
import { readQueue, dataFile } from '../../core/markReader.js';
import { capture, locate } from '../../core/markLocation.js';

describe('local agent policy, anchoring and history', () => {
    let base: string, root: string, marks: Marks, file: string;
    const alice = session(undefined, {
        TODO_TREE_AGENT: 'builder',
        TODO_TREE_CONVERSATION_ID: 'secret-chat',
        TODO_TREE_MODEL: 'model-a',
    });
    const bob = session('reviewer', {});
    const src = 'function pay() {\n  return retry(order);\n}\n';
    const input: Input = {
        file: '中文 task.ts',
        line: 2,
        column: 3,
        symbol: 'pay',
        kind: 'uncertain',
        reason: 'Retry could charge twice',
        verification: 'Simulate a timeout',
    };
    const create = (override: Partial<Input> = {}) =>
        marks.request(alice, 'mcp', { action: 'create', input: { ...input, ...override } }, 'queue');
    const policy = (mode: string) => marks.store.configure(policySchema.parse({ workspace: { mode } }));
    beforeEach(() => {
        base = mkdtempSync(join(tmpdir(), 'agent marks-'));
        root = join(base, 'repo');
        mkdirSync(root);
        file = join(root, input.file);
        writeFileSync(file, src);
        vi.stubEnv('TODO_TREE_MARK_HOME', join(base, 'storage'));
        marks = new Marks(root);
    });
    afterEach(() => {
        marks.close();
        vi.unstubAllEnvs();
        rmSync(base, { force: true, recursive: true, maxRetries: 4 });
    });
    it('defaults to manual, consumes only a matching approval and never edits the project', async () => {
        writeFileSync(join(root, 'policy.json'), '{"mode":"strict"}');
        const pending = await create();
        if (pending.status !== 'approval_required') throw Error('expected challenge');
        expect(marks.list({}).total).toBe(0);
        marks.store.approve(pending.requestId);
        expect((await create({ reason: 'something else' })).status).toBe('approval_required');
        expect((await marks.request(bob, 'mcp', { action: 'create', input })).status).toBe('approval_required');
        writeFileSync(file, src + '// new');
        expect((await create()).status).toBe('approval_required');
        writeFileSync(file, src);
        expect((await create()).status).toBe('created');
        expect((await create()).status).toBe('approval_required');
        expect(readFileSync(file, 'utf8')).toBe(src);
        expect(readdirSync(root).sort()).toEqual(['policy.json', input.file].sort());
        expect(readFileSync(dataFile(root)).includes(Buffer.from('retry(order)'))).toBe(false);
        expect(readQueue(root)).toHaveLength(1);
    });
    it('revokes grants after configuration changes and times out old grants', async () => {
        const p = await create();
        if (p.status !== 'approval_required') throw Error();
        marks.store.approve(p.requestId);
        policy('off');
        await expect(create()).rejects.toThrow('disabled');
        expect(() => marks.store.approve(p.requestId)).toThrow('disabled');
        policy('manual');
        const fresh = await create();
        if (fresh.status !== 'approval_required') throw Error();
        expect(fresh.requestId).not.toBe(p.requestId);
        expect(() => marks.store.approve(p.requestId)).toThrow('Unknown');
        marks.store.approve(fresh.requestId);
        const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 300100);
        try {
            expect((await create()).status).toBe('approval_required');
        } finally {
            clock.mockRestore();
        }
    });
    it.each([
        ['off', []],
        ['manual', []],
        ['core', ['critical']],
        ['uncertain', ['uncertain', 'assumption', 'unverified']],
        ['strict', ['uncertain', 'critical', 'unverified', 'workaround', 'assumption']],
    ] as const)('applies the %s preset', (mode, expected) => {
        policy(mode);
        expect(marks.policy(alice).automatic).toEqual(expected);
    });
    it('custom mode narrows per-launcher policy and cannot whitelist user-only requests', async () => {
        expect(() => policySchema.parse({ workspace: { mode: 'custom', kinds: ['user'] } })).toThrow();
        marks.store.configure({
            workspace: { mode: 'custom', kinds: ['uncertain', 'critical'] },
            snapshots: true,
            agents: [{ agent: 'builder', selection: { mode: 'core' } }],
        });
        expect((await create()).status).toBe('approval_required');
        expect((await create({ kind: 'critical' })).status).toBe('created');
        expect(marks.store.list().items[0].snapshot).toEqual(['  return retry(order);']);
        expect(marks.policy(bob).automatic).toEqual(['uncertain', 'critical']);
        expect((await create({ kind: 'user' })).status).toBe('approval_required');
    });
    it('does not reuse approvals after source or policy changes during an interactive prompt', async () => {
        await expect(
            marks.request(alice, 'mcp', { action: 'create', input }, async () => {
                writeFileSync(file, '// new\n' + src);
                return true;
            })
        ).rejects.toThrow('changed');
        expect(marks.list({}).total).toBe(0);
    });
    it('preserves the original actor, requires version checks and separates evidence from final review', async () => {
        policy('strict');
        const r = await create();
        if (r.status !== 'created') throw Error();
        const { id, version } = r.mark;
        expect((await create()).status).toBe('duplicate');
        await marks.request(bob, 'mcp', {
            action: 'update',
            input: { id, version, note: 'test first', assignee: 'lin' },
        });
        await expect(
            marks.request(alice, 'cli', { action: 'resolve', input: { id, version, note: 'passed' } })
        ).rejects.toThrow('Stale');
        await marks.request(bob, 'mcp', { action: 'resolve', input: { id, version: 2, note: 'ran tests' } });
        const m = marks.get(id);
        expect(m.status).toBe('review');
        expect(JSON.stringify(m)).not.toContain('secret-chat');
        expect(marks.handoff(id)).toContain('ran tests');
        expect(marks.list({ search: 'secret-chat' }).total).toBe(0);
        expect(marks.store.list({ search: 'secret-chat' }, true).total).toBe(1);
        expect(marks.store.get(id).origin.conversation.id).toBe('secret-chat');
        expect(marks.store.get(id).history[1].actor.conversation.source).toBe('local');
        marks.review({ id, action: 'resolve', version: 3 });
        expect(readQueue(root)).toHaveLength(0);
        await expect(
            marks.request(bob, 'mcp', { action: 'update', input: { id, version: 4, note: 'another note' } })
        ).rejects.toThrow('Closed');
        marks.review({ id, action: 'reopen', version: 4 });
        expect(marks.get(id).version).toBe(5);
    });
    it('distinguishes shifted, duplicated, changed, missing and manually reattached lines', async () => {
        policy('strict');
        const r = await create();
        if (r.status !== 'created') throw Error();
        const { id } = r.mark;
        expect(marks.get(id).location.state).toBe('exact');
        writeFileSync(file, '// shifted\r\n' + src);
        expect(marks.get(id).location.range?.line).toBe(3);
        expect(marks.get(id).location.state).toBe('moved');
        writeFileSync(file, src + src);
        expect(marks.get(id).location).toEqual({ state: 'ambiguous' });
        writeFileSync(file, 'different();');
        expect(marks.get(id).location).toEqual({ state: 'changed' });
        rmSync(file);
        expect(marks.get(id).location).toEqual({ state: 'unavailable' });
        writeFileSync(join(root, 'new.ts'), 'retry();');
        marks.review({ id, version: 1, action: 'reanchor', range: { file: 'new.ts', line: 1 } });
        expect(marks.get(id).location.state).toBe('exact');
        expect(marks.store.get(id).history[1].previous?.file).toBe(input.file);
    });
    it('validates ranges, UTF-16 positions, private paths and links before granting access', () => {
        expect(() => capture(root, { ...input, endColumn: 2 })).toThrow();
        expect(() => capture(root, { ...input, endLine: 100 })).toThrow();
        for (const file of [
            '../README',
            'C:\\file',
            '/file',
            'path/../file',
            '.env.local',
            '.git/config',
            'path/file:other',
        ])
            expect(() => capture(root, { ...input, file })).toThrow();
        mkdirSync(join(base, 'other'));
        writeFileSync(join(base, 'other', 'private.ts'), src);
        symlinkSync(join(base, 'other'), join(root, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
        expect(() => capture(root, { ...input, file: 'link/private.ts' })).toThrow();
        writeFileSync(file, 'x🎯y\ncode');
        const a = capture(root, { file: input.file, line: 1, column: 2, endLine: 2, endColumn: 4 }).anchor;
        expect(locate(root, a, true).lines).toEqual(['x🎯y', 'code']);
        vi.stubEnv('TODO_TREE_MARK_HOME', join(root, 'store'));
        expect(() => new Marks(root)).toThrow('outside');
    });
    it('separates two canonical workspaces sharing a private data directory', async () => {
        policy('strict');
        await create();
        const second = join(base, 'second');
        mkdirSync(second);
        const other = new Marks(second);
        try {
            expect(other.list({}).total).toBe(0);
            expect(other.policy(alice).mode).toBe('manual');
        } finally {
            other.close();
        }
    });
});
