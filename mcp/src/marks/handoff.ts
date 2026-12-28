import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { digest, relativeFile } from '../../../core/markLocation.js';
import { kinds } from '../../../core/markReader.js';
import { idSchema, operator, rangeSchema, text, type Mark, type Actor } from './model.js';
import { fingerprint } from './service.js';
import type { Store } from './store.js';

const positive = z.number().int().positive().max(2147483647);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const anchorSchema = rangeSchema
    .required()
    .extend({
        fileHash: hash,
        lineHash: hash,
        symbolHash: hash.optional(),
        firstLineLength: z.number().int().min(0).max(8000).optional(),
        repeated: z.boolean().optional(),
        before: hash.optional(),
        after: hash.optional(),
    })
    .strict()
    .refine(
        (a) =>
            relativeFile(a.file) === a.file &&
            a.endLine >= a.line &&
            a.endLine - a.line < 20 &&
            (a.line !== a.endLine || a.endColumn > a.column),
        'Invalid relative path or selection.'
    );
const itemSchema = z
    .object({
        id: idSchema,
        version: positive,
        kind: z.enum(kinds),
        reason: text(800),
        verify: text(800),
        source: z.string().regex(/^reviewer-[a-f0-9]{8}$/),
        anchor: anchorSchema,
        round: positive,
        commit: z
            .string()
            .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
            .optional(),
    })
    .strict();
const unique = (items: { id: string }[]) => new Set(items.map((item) => item.id)).size === items.length;
export const bundleSchema = z
    .object({
        format: z.literal('todo-tree-handoff'),
        version: z.literal(1),
        items: z.array(itemSchema).min(1).max(200).refine(unique, 'Repeated mark ID.'),
    })
    .strict()
    .refine((b) => Buffer.byteLength(JSON.stringify(b, null, 2) + '\n') <= 2097152, 'Handoff exceeds 2 MiB.');
export type Bundle = z.infer<typeof bundleSchema>;
const edits = z
    .array(
        z
            .object({ id: idSchema, version: positive, reason: text(800).optional(), verify: text(800).optional() })
            .strict()
    )
    .min(1)
    .max(200)
    .refine(unique, 'Repeated mark ID.');
const exportSchema = z.object({ items: edits, previous: bundleSchema.optional() }).strict();
const importSchema = z.object({ bundle: bundleSchema, confirm: hash.optional() }).strict();
const undoSchema = z.object({ batch: idSchema, confirm: hash.optional() }).strict();

// No raw identities, Git branch names, local paths, grants, event notes or code in the transfer.
// User text still requires review. Hide known private identifiers and obvious absolute paths by default.
function redact(value: string, m: Mark) {
    const actors = [m.origin, ...m.history.map((e) => e.actor)];
    for (const actor of actors) {
        value = value.replaceAll(actor.conversation.id, '[private]');
        if (actor.conversation.url) value = value.replaceAll(actor.conversation.url, '[private]');
    }
    return value
        .replace(/(?:[a-z]:[\/\\]|\\\\|(?<![\w:/])\/)[^\s]+/giu, '[path]')
        .replace(/\b[a-f0-9]{64}\b/giu, '[private]');
}
export function exportBundle(store: Store, input: unknown) {
    const { items, previous } = exportSchema.parse(input);
    return store.write(() => {
        const aliases = new Map<string, string>();
        const conflicts: { id: string; reason: string }[] = [];
        const entries: Bundle['items'] = [];
        for (const edit of items) {
            const m = store.find(edit.id);
            if (!m || m.version !== edit.version) {
                conflicts.push({ id: edit.id, reason: m ? 'Stale mark version.' : 'Mark removed.' });
                continue;
            }
            const key = JSON.stringify([m.origin.agent, m.origin.conversation.id]);
            const saved = previous?.items.find((x) => x.id === edit.id && x.version === edit.version);
            const source = aliases.get(key) ?? saved?.source ?? 'reviewer-' + randomBytes(4).toString('hex');
            aliases.set(key, source);
            const {
                file,
                line,
                column,
                endLine,
                endColumn,
                fileHash,
                lineHash,
                symbolHash,
                firstLineLength,
                repeated,
                before,
                after,
            } = m.anchor;
            entries.push({
                id: m.id,
                version: m.version,
                kind: m.kind,
                reason: redact(edit.reason ?? m.reason, m),
                verify: redact(edit.verify ?? m.verification, m),
                source,
                anchor: {
                    file,
                    line,
                    column,
                    endLine,
                    endColumn,
                    fileHash,
                    lineHash,
                    symbolHash,
                    firstLineLength,
                    repeated,
                    before,
                    after,
                },
                round: m.round ?? 1,
                commit: (m.anchorGit ?? m.git).commit,
            });
        }
        if (conflicts.length) return { conflicts };
        return { bundle: bundleSchema.parse({ format: 'todo-tree-handoff', version: 1, items: entries }), conflicts };
    });
}

function previewToken(store: Store, confirm: string | undefined, data: unknown) {
    const token = digest(JSON.stringify([store.root, store.policyVersion(), data]));
    if (confirm && token !== confirm) throw new Error('Preview changed. Review the latest version and confirm again.');
    return token;
}

export function importBundle(store: Store, input: unknown) {
    const { bundle, confirm } = importSchema.parse(input);
    return store.write(() => {
        if (store.policy().workspace.mode === 'off') throw new Error('Agent marks disabled. No changes made.');
        const existing = new Map(store.transfers().map((m) => [m.transfer!.id, m]));
        const additions = new Map<string, Mark>();
        const batch = randomUUID(),
            at = new Date().toISOString();
        const items = bundle.items.map((item) => {
            const { id, version, kind, reason, verify, anchor, round, source, commit } = item;
            // A new export has new aliases. They do not change the identity of a source revision.
            const checksum = digest(JSON.stringify({ ...item, source: undefined }));
            const prior = existing.get(id);
            if (prior) {
                const duplicate =
                    prior.transfer!.version === version && prior.transfer!.checksum === checksum && prior.version === 1;
                return {
                    id,
                    action: duplicate ? 'duplicate' : 'conflict',
                    localId: prior.id,
                    version: prior.version,
                    reason: duplicate
                        ? undefined
                        : prior.version !== 1
                          ? 'Modified locally.'
                          : 'Different source version or content.',
                };
            }
            const key = fingerprint(kind, reason, anchor);
            const local = store.find(id) ?? store.duplicate(key);
            if (local || additions.has(key))
                return {
                    id,
                    action: 'conflict',
                    localId: local?.id,
                    version: local?.version,
                    reason: 'Existing local mark or duplicate finding.',
                };
            const origin: Actor = {
                agent: source,
                source: 'local',
                conversation: { id: batch + '-' + source, source: 'local' },
            };
            additions.set(key, {
                id: randomUUID(),
                version: 1,
                kind,
                reason,
                verification: verify,
                anchor,
                round: 1,
                origin,
                status: 'open',
                git: { commit },
                created: at,
                updated: at,
                transfer: { id, version, round, batch, checksum },
                history: [{ action: 'import', tool: 'handoff:v1', via: 'reviewer', at, actor: operator, round: 1 }],
            });
            return { id, action: 'add' };
        });
        const token = previewToken(store, confirm, [bundle, items]);
        if (confirm) for (const [key, m] of additions) store.put(m, key);
        return { token, items, batch: confirm && additions.size ? batch : undefined };
    });
}

export function batches(store: Store) {
    const groups = new Map<string, { batch: string; created: string; count: number }>();
    for (const m of store.transfers()) {
        const batch = m.transfer!.batch;
        const group = groups.get(batch) ?? { batch, created: m.created, count: 0 };
        group.count++;
        groups.set(batch, group);
    }
    return { batches: [...groups.values()].sort((a, b) => b.created.localeCompare(a.created)) };
}
export function undoBatch(store: Store, input: unknown) {
    const { batch, confirm } = undoSchema.parse(input);
    return store.write(() => {
        const items = store.transfers(batch).map((m) => ({
            id: m.transfer!.id,
            localId: m.id,
            version: m.version,
            title: m.reason,
            file: m.anchor.file,
            line: m.anchor.line,
            action: m.version === 1 ? 'remove' : 'conflict',
            reason: m.version === 1 ? undefined : 'Modified locally.',
        }));
        if (!items.length) throw new Error('Unknown or already removed batch.');
        const token = previewToken(store, confirm, [batch, items]);
        if (confirm)
            for (const item of items)
                if (item.action === 'remove') store.removeInTransaction(item.localId, item.version);
        return { token, batch, items };
    });
}
