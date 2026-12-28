import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { digest, type Span, type Anchor } from '../../../core/markLocation.js';
import { kinds, statuses, type Kind, type MarkSummary } from '../../../core/markReader.js';

export const modes = ['off', 'manual', 'uncertain', 'core', 'strict', 'custom'] as const;
export const autoKinds = kinds.filter((k) => k !== 'user');
export const text = (max: number) =>
    z
        .string()
        .trim()
        .min(1)
        .max(max)
        .regex(/^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+$/u, 'Use plain single-line text.');
export const idSchema = z.string().uuid();
export const requestSchema = z.string().regex(/^[0-9a-f]{24}$/);
const coord = z.number().int().positive().max(2147483647);
export const rangeSchema = z
    .object({
        file: text(1024).describe('Relative source path under the configured workspace.'),
        line: coord.describe('One-based line number.'),
        column: coord.optional().describe('One-based UTF-16 column.'),
        endLine: coord.optional().describe('Inclusive last line.'),
        endColumn: coord.optional().describe('Exclusive end column.'),
    })
    .strict();
export const createSchema = rangeSchema.extend({
    kind: z.enum(kinds),
    symbol: text(180).optional(),
    reason: text(800).describe(
        'Concrete evidence or assumption and its impact. Never include credentials or private chat text.'
    ),
    verification: text(800).describe('Actionable check a human or a second agent can perform.'),
});
export const updateSchema = z
    .object({ id: idSchema, version: coord, note: text(1200), assignee: text(100).optional() })
    .strict();
export const risks = ['low', 'normal', 'high', 'critical'] as const;
export const riskSchema = z.enum(risks);
export const riskOf = (m: Mark) => (m.kind === 'critical' ? 'critical' : (m.risk ?? 'normal'));
export const daySchema = z.string().date();
const checkFields = { check: text(800).optional(), result: z.enum(['passed', 'failed', 'inconclusive']).optional() };
const ciUrl = text(500)
    .url()
    .refine((value) => {
        if (!URL.canParse(value)) return false;
        const u = new URL(value);
        return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash;
    }, 'Use an HTTPS URL without credentials, query or fragment.');
export const resolveSchema = updateSchema.extend({
    ...checkFields,
    ciUrl: ciUrl.optional(),
    reviewToken: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional()
        .describe('Echo the reviewToken from get_mark_context taken before running the check.'),
});
export const humanSchema = z
    .object({
        id: idSchema,
        version: coord,
        action: z.enum(['accept', 'dismiss', 'resolve', 'reopen', 'note', 'reanchor', 'defer', 'risk', 'evidence']),
        ...checkFields,
        expectedCommit: z
            .string()
            .regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/)
            .nullable()
            .optional(),
        expectedHash: z
            .string()
            .regex(/^[a-f0-9]{64}$/)
            .optional(),
        risk: riskSchema.optional(),
        deferUntil: daySchema.nullable().optional(),
        note: text(1200).optional(),
        assignee: text(100).optional(),
        range: rangeSchema.optional(),
    })
    .strict();
export const querySchema = z
    .object({
        status: z.enum(statuses).optional(),
        kind: z.enum(kinds).optional(),
        agent: text(100).optional(),
        search: text(200).optional(),
        sessionRef: z
            .string()
            .regex(/^[a-f0-9]{12}$/)
            .optional(),
        risk: riskSchema.optional(),
        branch: text(256).optional(),
        assignee: text(100).optional(),
        offset: z.number().int().nonnegative().safe().optional(),
        limit: z.number().int().min(1).max(200).optional(),
    })
    .strict();

const selection = z
    .object({ mode: z.enum(modes), kinds: z.array(z.enum(kinds)).max(5).optional() })
    .strict()
    .superRefine((p, ctx) => {
        if (
            p.mode === 'custom'
                ? !p.kinds?.length || p.kinds.includes('user') || new Set(p.kinds).size !== p.kinds.length
                : p.kinds !== undefined
        )
            ctx.addIssue({ code: 'custom', message: 'Set one or more distinct non-user kinds only in custom mode.' });
    });
export const policySchema = z
    .object({
        workspace: selection,
        agents: z
            .array(z.object({ agent: text(100), selection }).strict())
            .max(30)
            .default([]),
        snapshots: z.boolean().default(false),
        preview: z.boolean().optional(),
    })
    .strict()
    .superRefine((p, ctx) => {
        if (new Set(p.agents.map((a) => a.agent)).size !== p.agents.length)
            ctx.addIssue({ code: 'custom', message: 'Duplicate agent rule.' });
    });
export type Policy = z.infer<typeof policySchema>;
export type Selection = Policy['workspace'];
export const defaultPolicy = (): Policy => ({ workspace: { mode: 'manual' }, agents: [], snapshots: false });
export type Actor = {
    agent: string;
    source: 'launcher' | 'client' | 'local';
    model?: string;
    conversation: { id: string; source: 'launcher' | 'local'; title?: string; url?: string };
};
export type Event = {
    at: string;
    actor: Actor;
    tool: string;
    action: string;
    note?: string;
    assignee?: string;
    via: 'automatic' | 'grant' | 'prompt' | 'reviewer';
    previous?: Anchor;
    round?: number;
    sourceHash?: string;
    verification?: string;
    range?: Required<Span>;
    git?: Mark['git'];
    evidence?: {
        source: 'agent' | 'human' | 'ci';
        check: string;
        result: 'passed' | 'failed' | 'inconclusive';
        ciUrl?: string;
    };
    risk?: Mark['risk'];
    deferUntil?: string | null;
};
export type Mark = MarkSummary & {
    risk?: z.infer<typeof riskSchema>;
    deferUntil?: string;
    created: string;
    updated: string;
    symbol?: string;
    assignee?: string;
    origin: Actor;
    git: { branch?: string; commit?: string };
    snapshot?: string[];
    round?: number;
    recurrenceOf?: string;
    transfer?: { id: string; version: number; round: number; batch: string; checksum: string };
    anchorGit?: { branch?: string; commit?: string };
    history: Event[];
};
export type Input = z.infer<typeof createSchema>;
export type Edit = z.infer<typeof resolveSchema>;
export type Human = z.infer<typeof humanSchema>;
export type Query = z.infer<typeof querySchema>;

function allowed(s: Selection): Kind[] {
    switch (s.mode) {
        case 'strict':
            return autoKinds;
        case 'uncertain':
            return ['uncertain', 'assumption', 'unverified'];
        case 'core':
            return ['critical'];
        case 'custom':
            return s.kinds ?? [];
        default:
            return [];
    }
}

export function effective(p: Policy, actor: Actor) {
    // Only a launcher identity can match an agent rule. A client-provided name is informational.
    const rule =
        actor.source === 'launcher' ? p.agents.find((item) => item.agent === actor.agent)?.selection : undefined;
    const enabled = p.workspace.mode !== 'off' && rule?.mode !== 'off';
    const automatic = allowed(p.workspace).filter((k) => !rule || allowed(rule).includes(k));
    return {
        mode: p.workspace.mode,
        restriction: rule?.mode,
        enabled,
        automatic,
        snapshots: p.snapshots,
        preview: p.preview ?? true,
        agent: actor.agent,
        source: actor.source,
        conversationSource: actor.conversation.source,
        sessionRef: publicActor(actor).sessionRef,
        requiresApproval: kinds.filter((k) => enabled && !automatic.includes(k)),
        kinds,
    };
}

export function session(client?: string, env: NodeJS.ProcessEnv = process.env): Actor {
    const clean = (s: string | undefined, n = 100) => (s === undefined ? undefined : text(n).parse(s));
    const name = clean(env.TODO_TREE_AGENT);
    const id = clean(env.TODO_TREE_CONVERSATION_ID, 256);
    const url = clean(env.TODO_TREE_CONVERSATION_URL, 1024);
    if (url) {
        const dest = new URL(url);
        if (!id || dest.protocol !== 'https:' || dest.username || dest.password || dest.search || dest.hash)
            throw new Error(
                'Conversation links require a launcher ID and a plain HTTPS URL without credentials, query or fragment.'
            );
    }
    return {
        agent: name ?? clean(client) ?? 'local-cli',
        source: name ? 'launcher' : client ? 'client' : 'local',
        model: clean(env.TODO_TREE_MODEL),
        conversation: {
            id: id ?? 'local-' + randomUUID(),
            source: id ? 'launcher' : 'local',
            title: clean(env.TODO_TREE_CONVERSATION_TITLE, 200),
            url,
        },
    };
}

export const operator: Actor = {
    agent: 'Local reviewer',
    source: 'local',
    conversation: { id: 'local-review', source: 'local' },
};

export function publicActor(a: Actor) {
    return {
        agent: a.agent,
        source: a.source,
        model: a.model,
        sessionRef: digest(a.agent + '\0' + a.conversation.id).slice(0, 12),
        conversationSource: a.conversation.source,
    };
}

export function publicMark(m: Mark, details = false) {
    const {
        origin,
        history,
        anchor,
        id,
        kind,
        reason,
        verification,
        status,
        version,
        created,
        updated,
        assignee,
        git,
        symbol,
    } = m;
    const { file, line, column, endLine, endColumn } = anchor;
    return {
        id,
        kind,
        reason,
        verification,
        status,
        version,
        created,
        updated,
        assignee,
        git,
        symbol,
        origin: publicActor(origin),
        risk: riskOf(m),
        deferUntil: m.deferUntil,
        round: m.round ?? 1,
        recurrenceOf: m.recurrenceOf,
        transfer: m.transfer && { id: m.transfer.id, version: m.transfer.version, round: m.transfer.round },
        anchorGit: m.anchorGit,
        anchor: { file, line, column, endLine, endColumn } satisfies Span,
        ...(details
            ? {
                  history: history.map(
                      ({
                          actor,
                          previous,
                          at,
                          via,
                          tool,
                          action,
                          round,
                          git,
                          note,
                          assignee,
                          verification,
                          range,
                          evidence,
                          risk,
                          deferUntil,
                      }) => ({
                          evidence,
                          risk,
                          deferUntil,
                          at,
                          via,
                          tool,
                          action,
                          round,
                          git,
                          note,
                          assignee,
                          verification,
                          actor: publicActor(actor),
                          range,
                          ...(previous ? { previous: { file: previous.file, line: previous.line } } : {}),
                      })
                  ),
              }
            : {}),
    };
}
