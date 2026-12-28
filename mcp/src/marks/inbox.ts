import { z } from 'zod';
import { digest, revision } from '../../../core/markLocation.js';
import { daySchema, idSchema, operator, publicActor, riskOf, text, type Mark, type Event } from './model.js';
import { locateMany } from './tracking.js';
import { validEvidence } from './service.js';
import type { Store } from './store.js';

function closed(m: Mark) {
    return m.status === 'resolved' || m.status === 'dismissed';
}

export function inbox(root: string, items: Mark[]) {
    const commit = items.length ? revision(root).commit : undefined;
    const locations = locateMany(root, items, commit);
    return items.map((m) => {
        const here = locations.get(m.id)!;
        const evidence = validEvidence(m, here, commit);
        const group = closed(m)
            ? 'closed'
            : !here.range
              ? 'locate'
              : m.status === 'review' && evidence?.evidence?.result === 'passed'
                ? 'confirm'
                : 'verify';
        const { id, version, status, kind, origin, updated, reason, assignee, deferUntil } = m;
        return {
            id,
            version,
            status,
            kind,
            updated,
            reason,
            assignee,
            deferUntil,
            file: m.anchor.file,
            line: here.range?.line ?? m.anchor.line,
            agent: origin.agent,
            sessionRef: publicActor(origin).sessionRef,
            branch: m.git.branch,
            risk: riskOf(m),
            group,
        };
    });
}

const selection = z
    .array(z.object({ id: idSchema, version: z.number().int().positive().safe() }).strict())
    .min(1)
    .max(200)
    .refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length, 'Repeated selection.');
const common = {
    items: selection,
    confirm: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
};
const operation = z.discriminatedUnion('action', [
    z.object({ ...common, action: z.literal('assign'), assignee: text(100) }).strict(),
    z.object({ ...common, action: z.literal('defer'), deferUntil: daySchema.nullable() }).strict(),
]);

// Bind the preview to the requested versions, never to row order in a filtered page.
// A concurrent edit leaves that item untouched while other reviewed rows may proceed.
export function batchReview(store: Store, input: unknown) {
    const { confirm, ...plan } = operation.parse(input);
    return store.write(() => {
        const token = digest(JSON.stringify([store.root, store.policyVersion(), plan]));
        if (confirm && token !== confirm) throw new Error('Preview changed. Review the selection again.');
        const items = plan.items.map(({ id, version }) => {
            const m = store.find(id);
            if (!m || m.version !== version || closed(m))
                return {
                    id,
                    version,
                    action: 'conflict',
                    reason: !m ? 'Mark removed.' : closed(m) ? 'Closed mark.' : 'Stale mark version.',
                };
            const row = {
                id,
                version,
                action: plan.action,
                title: m.reason,
                file: m.anchor.file,
                line: m.anchor.line,
                previous: plan.action === 'assign' ? m.assignee : m.deferUntil,
            };
            if (confirm) {
                const event: Event = {
                    action: plan.action,
                    at: new Date().toISOString(),
                    actor: operator,
                    tool: 'workbench:batch',
                    via: 'reviewer',
                    round: m.round ?? 1,
                };
                if (plan.action === 'assign') m.assignee = event.assignee = plan.assignee;
                else {
                    event.deferUntil = plan.deferUntil;
                    m.deferUntil = plan.deferUntil ?? undefined;
                }
                m.version++;
                m.updated = event.at;
                m.history.push(event);
                store.put(m);
            }
            return row;
        });
        return { items, token };
    });
}
