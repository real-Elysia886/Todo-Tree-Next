import { it, expect } from 'vitest';
import { demonstration } from '../src/marks/demo.js';
import { batchReview, inbox } from '../src/marks/inbox.js';

it('filters by session, branch, risk and owner and previews independent batch conflicts', async () => {
    const { marks: m, cleanup } = await demonstration('en');
    try {
        const rows = inbox(m.root, m.store.list().items);
        const stale = m.list({ status: 'review' }).items[0];
        expect(rows.find((r) => r.id === stale.id)?.group).toBe('verify');
        const first = rows.find((r) => r.kind === 'critical')!;
        expect(m.list({ risk: 'critical', assignee: 'chen', sessionRef: first.sessionRef }).items[0].id).toBe(first.id);
        expect(m.list({ branch: 'other' }).total).toBe(0);
        const items = rows.map(({ id, version }) => ({ id, version }));
        const plan = { items, action: 'assign', assignee: 'team A' };
        const preview = batchReview(m.store, plan);
        expect(m.list({ assignee: 'team A' }).total).toBe(0);
        expect(() => batchReview(m.store, { ...plan, action: 'resolve' })).toThrow();
        expect(() => batchReview(m.store, { ...plan, assignee: 'team B', confirm: preview.token })).toThrow('Preview');
        m.review({ ...items[0], action: 'note', note: 'concurrent edit' });
        m.store.forget(items[1].id, items[1].version);
        const changed = batchReview(m.store, { ...plan, confirm: preview.token });
        expect(changed.items.map((x) => x.action)).toEqual(['conflict', 'conflict', 'assign', 'assign']);
        expect(m.list({ assignee: 'team A' }).total).toBe(2);
        const after = m.list({}).items;
        const later = {
            action: 'defer',
            items: after.map(({ id, version }) => ({ id, version })),
            deferUntil: '2032-12-31',
        };
        const p = batchReview(m.store, later);
        batchReview(m.store, { ...later, confirm: p.token });
        for (const mark of after)
            expect(m.get(mark.id)).toMatchObject({
                status: mark.status,
                round: mark.round,
                deferUntil: later.deferUntil,
            });
        expect(() => batchReview(m.store, { ...later, items: [items[0], items[0]] })).toThrow();
    } finally {
        m.close();
        cleanup();
    }
});
