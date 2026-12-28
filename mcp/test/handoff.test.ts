import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Ajv from 'ajv';
import { Marks } from '../src/marks/service.js';
import { session } from '../src/marks/model.js';
import { batches, bundleSchema, exportBundle, importBundle, undoBatch, type Bundle } from '../src/marks/handoff.js';

const valid = new Ajv().compile(JSON.parse(readFileSync('schemas/handoff-v1.schema.json', 'utf8')));
const actor = session('client', { TODO_TREE_AGENT: 'LocalOnly', TODO_TREE_CONVERSATION_ID: 'private-conversation' });
const input = {
    file: 'refund.ts',
    line: 1,
    kind: 'critical' as const,
    reason: 'Timeout retry may refund twice',
    verification: 'Check one payment',
};
let base: string, a: Marks, b: Marks, bundle: Bundle, items: { id: string; version: number }[];
beforeEach(async () => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'handoff-')));
    function open(name: string) {
        const root = join(base, name);
        mkdirSync(root);
        writeFileSync(join(root, input.file), 'refund(snapshotSecret);\nalert();');
        vi.stubEnv('TODO_TREE_MARK_HOME', join(base, name + '-private'));
        return new Marks(root);
    }
    a = open('a');
    b = open('b');
    a.store.configure({ workspace: { mode: 'strict' }, snapshots: true, agents: [] });
    items = [];
    for (const line of [1, 2]) {
        const r = await a.request(actor, 'mcp', {
            action: 'create',
            input: {
                ...input,
                line,
                reason: line === 1 ? 'Replace this' : 'Check private-conversation /local/private',
            },
        });
        if (r.status !== 'created') throw Error(r.status);
        const m = a.review({ id: r.mark.id, version: 1, action: 'note', note: 'logSecret' });
        items.push({ id: m.id, version: m.version });
    }
    const first = exportBundle(a.store, { items }).bundle!;
    bundle = exportBundle(a.store, {
        items: [{ ...items[0], reason: input.reason }, items[1]],
        previous: first,
    }).bundle!;
    expect(bundle.items[0].source).toBe(first.items[0].source);
    await b.request(
        actor,
        'mcp',
        { action: 'create', input: { ...input, reason: 'existing local' } },
        async () => true
    );
});
afterEach(() => {
    a.close();
    b.close();
    vi.unstubAllEnvs();
    rmSync(base, { recursive: true, force: true, maxRetries: 4 });
});
function receive() {
    const plan = importBundle(b.store, { bundle });
    return importBundle(b.store, { bundle, confirm: plan.token });
}

describe('v1 handoff', () => {
    it('T03 exports only the public schema and freezes a reviewed preview', () => {
        expect(valid(bundle), JSON.stringify(valid.errors)).toBe(true);
        expect(bundle.items[1].source).toBe(bundle.items[0].source);
        expect(exportBundle(a.store, { items }).bundle!.items[0].source).not.toBe(bundle.items[0].source);
        expect(JSON.stringify(bundle)).not.toMatch(
            /Replace this|LocalOnly|snapshotSecret|private-conversation|logSecret|[\\/]local|sessionRef|sqlite|grant|reviewer-only/
        );
        expect(
            exportBundle(a.store, {
                items: bundle.items.map(({ id, version, reason, verify }) => ({ id, version, reason, verify })),
                previous: bundle,
            }).bundle
        ).toEqual(bundle);
        a.review({ ...items[0], action: 'note', note: 'concurrent' });
        expect(exportBundle(a.store, { items, previous: bundle }).conflicts[0].id).toBe(items[0].id);
    });
    it('T04 preserves local ownership and requires a preview even with manual mode', () => {
        expect(importBundle(b.store, { bundle }).items.map((x) => x.action)).toEqual(['add', 'add']);
        expect(b.list({}).total).toBe(1);
        expect(() => importBundle(b.store, { bundle, confirm: 'a'.repeat(64) })).toThrow(/Preview/);
        receive();
        expect(b.list({}).total).toBe(3);
        const imported = b.list({}).items.find((m) => m.transfer?.id === items[0].id)!;
        expect(imported.id).not.toBe(items[0].id);
        expect(b.get(imported.id)).toMatchObject({
            status: 'open',
            version: 1,
            round: 1,
            reason: input.reason,
            origin: { agent: bundle.items[0].source },
            location: { state: 'exact' },
        });
        expect(b.policy(actor).mode).toBe('manual');
        expect(b.store.pending()).toEqual([]);
    });
    it('T05 reports duplicates and conflicts without stale confirmation or overwrite', () => {
        const p = importBundle(b.store, { bundle });
        receive();
        expect(() => importBundle(b.store, { bundle, confirm: p.token })).toThrow(/Preview/);
        expect(receive().items.map((x) => x.action)).toEqual(['duplicate', 'duplicate']);
        bundle.items[0].reason = 'different';
        bundle.items[1].version++;
        expect(receive().items.map((x) => x.action)).toEqual(['conflict', 'conflict']);
        expect(b.list({}).total).toBe(3);
        expect(b.list({ search: 'different' }).total).toBe(0);
    });
    it('T06 rejects partial or unrecognised input and undoes only pristine members', () => {
        for (const bad of [
            { ...bundle, version: 2 },
            { ...bundle, extra: 'auth' },
            { ...bundle, items: [bundle.items[0], bundle.items[0]] },
            ...[
                { status: 'resolved' },
                { verify: '' },
                { anchor: { ...bundle.items[1].anchor, file: '../oops' } },
                { snapshot: ['source'] },
            ].map((p) => ({ ...bundle, items: [bundle.items[0], { ...bundle.items[1], ...p }] })),
        ]) {
            expect(valid(bad)).toBe(false);
            expect(() => bundleSchema.parse(bad)).toThrow();
            expect(() => importBundle(b.store, { bundle: bad })).toThrow();
        }
        expect(b.list({}).total).toBe(1);
        const { batch } = receive();
        const plan = undoBatch(b.store, { batch });
        b.review({ id: plan.items[0].localId, version: 1, action: 'accept' });
        expect(() => undoBatch(b.store, { batch, confirm: plan.token })).toThrow(/Preview/);
        const fresh = undoBatch(b.store, { batch });
        expect(undoBatch(b.store, { batch, confirm: fresh.token }).items.map((x) => x.action)).toEqual([
            'conflict',
            'remove',
        ]);
        expect(b.list({}).total).toBe(2);
        expect(batches(b.store).batches[0].count).toBe(1);
    });
    it('T02 denies imports and retries across policy changes', async () => {
        const preview = importBundle(b.store, { bundle });
        b.store.configure({ workspace: { mode: 'off' }, agents: [], snapshots: false });
        expect(() => importBundle(b.store, { bundle, confirm: preview.token })).toThrow(/disabled/);
        await expect(
            b.request(session('pretend-admin', {}), 'mcp', { action: 'create', input }, async () => true)
        ).rejects.toThrow(/disabled/);
        expect(b.list({}).total).toBe(1);
    });
});
