import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { digest, relativeFile } from '../../../core/markLocation.js';
import { statuses } from '../../../core/markReader.js';
import { idSchema, riskOf, riskSchema, risks, type Mark } from './model.js';
import type { Store } from './store.js';
import { locateMany } from './tracking.js';
import { validEvidence } from './service.js';

const oid = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const project = z
    .string()
    .max(200)
    .regex(/^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/);
const path = z.string().refine((name) => {
    try {
        return relativeFile(name) === name;
    } catch {
        return false;
    }
});
const positive = z.number().int().positive().safe();
const location = z.object({ file: path, line: positive, blob: oid }).strict();
const reasons = z.enum(['duplicate', 'false-positive', 'accepted-risk', 'out-of-scope']);
const decision = z.discriminatedUnion('result', [
    z.object({ by: z.literal('human'), result: z.literal('passed'), commit: oid, round: positive }).strict(),
    z
        .object({
            by: z.literal('human'),
            result: z.literal('dismissed'),
            commit: oid,
            round: positive,
            base: oid,
            reason: reasons,
        })
        .strict(),
]);
const entry = z
    .object({
        ref: idSchema,
        version: positive,
        round: positive,
        risk: riskSchema,
        status: z.enum(statuses),
        location: location.optional(),
        review: decision.optional(),
        deferred: z.literal(true).optional(),
        evidence: z.enum(['missing', 'expired', 'pending', 'failed', 'passed']),
    })
    .strict();
const scope = {
    repository: project,
    base: oid,
    head: oid,
    scope: z.literal('repository'),
    count: z.number().int().min(0).max(100000),
};
export const manifestSchema = z
    .object({
        format: z.literal('todo-tree-review'),
        version: z.literal(1),
        ...scope,
        items: z.array(entry).max(100000),
    })
    .strict()
    .refine(
        (m) => m.count === m.items.length && new Set(m.items.map((item) => item.ref)).size === m.count,
        'Incomplete or duplicated review.'
    );
const trustSchema = z
    .object({
        ...scope,
        sha256: hash,
        reviewer: z.string().regex(/^[\w.-]{1,100}$/),
        minimum: riskSchema.default('critical'),
    })
    .strict();
type Entry = z.infer<typeof entry>;
export type Manifest = z.infer<typeof manifestSchema>;
const limit = 32 * 1024 * 1024;

// A receipt belongs to the declared repository review. It never changes any private mark.
const receiptSchema = z
    .object({
        ...scope,
        format: z.literal('todo-tree-ci'),
        version: z.literal(1),
        manifest: hash,
        minimum: riskSchema,
        reviewer: z.string().regex(/^[\w.-]{1,100}$/),
        time: z.string().datetime(),
        outcome: z.enum(['blocked', 'passed']),
        blocked: z.number().int().nonnegative().safe(),
    })
    .strict()
    .refine((r) => r.blocked <= r.count && (r.outcome === 'passed') === (r.blocked === 0));
export type Receipt = z.infer<typeof receiptSchema>;
export function writeReceipt(report: AgentReport, file: string) {
    if (!report.strict || report.source !== 'trusted-ci')
        throw new Error('A CI receipt requires trusted strict review.');
    const { repository, head, base, scope, count, minimum, reviewer, outcome, sha256, findings } = report;
    const data = receiptSchema.parse({
        format: 'todo-tree-ci',
        version: 1,
        manifest: sha256,
        repository,
        head,
        base,
        scope,
        count,
        minimum,
        reviewer,
        outcome,
        blocked: findings.length,
        time: new Date().toISOString(),
    });
    const raw = JSON.stringify(data, null, 2) + '\n';
    writeFileSync(file, raw, { mode: 0o600, flag: 'wx' });
    return digest(raw);
}
export function readReceipt(root: string, file: string, repository?: string) {
    const pin = process.env.TODO_TREE_CI_RECEIPT_SHA256;
    if (!pin || !repository) throw new Error('Set an independent CI receipt digest and --repository OWNER/NAME.');
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 8192) throw new Error('Expected a small CI receipt.');
    const bytes = readFileSync(file);
    if (createHash('sha256').update(bytes).digest('hex') !== pin) throw new Error('CI receipt digest mismatch.');
    const data = receiptSchema.parse(decode(bytes.toString('utf8')));
    if (data.repository !== repository || snapshot(root, data.base).base !== data.base)
        throw new Error('CI receipt scope mismatch.');
    return data;
}

function git(root: string, ...args: string[]) {
    try {
        return execFileSync('git', ['--no-optional-locks', '--literal-pathspecs', ...args], {
            cwd: root,
            windowsHide: true,
            timeout: 6000,
            maxBuffer: 3 * 1024 * 1024,
            stdio: ['ignore', 'pipe', 'ignore'],
            env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
        });
    } catch {
        throw new Error('Cannot verify review against the Git snapshot. Check history and repository root.');
    }
}
function snapshot(root: string, base: string) {
    if (!base || base.startsWith('-') || git(root, 'rev-parse', '--show-prefix').toString().trim())
        throw new Error('Use a repository root and a valid review base.');
    const head = git(root, 'rev-parse', '--verify', 'HEAD').toString().trim();
    const commit = git(root, 'rev-parse', '--verify', '--end-of-options', base + '^{commit}')
        .toString()
        .trim();
    return { head, base: git(root, 'merge-base', commit, head).toString().trim() };
}
// Git may store LF while the local reviewer reads CRLF. Use the same normalized text as capture().
function targetFiles(root: string, head: string) {
    const cache = new Map<string, { blob: string; hash: string; lines: number } | null>();
    return (file: string) => {
        if (!cache.has(file)) {
            const blob = git(root, 'ls-tree', '-z', head, '--', file)
                .toString()
                .match(/^100\d{3} blob ([a-f0-9]+)\t/)?.[1];
            if (!blob || Number(git(root, 'cat-file', '-s', blob).toString()) > 2097152) cache.set(file, null);
            else {
                const body = new TextDecoder('utf-8', { fatal: true })
                    .decode(git(root, 'cat-file', 'blob', blob))
                    .replace(/\r\n?/g, '\n');
                cache.set(file, { blob, hash: digest(body), lines: body.split('\n').length });
            }
        }
        return cache.get(file);
    };
}

// Only publish enumerated conclusions. A dismissal needs an explicit scope-specific reason code at export.
export function createManifest(store: Store, repository: string, baseRef: string, exceptions: string[] = []): Manifest {
    const root = store.root;
    project.parse(repository);
    const { head, base } = snapshot(root, baseRef);
    const requested = new Map<string, z.infer<typeof reasons>>();
    for (const arg of exceptions) {
        const [id, reason] = z.tuple([idSchema, reasons]).parse(arg.split('='));
        if (requested.has(id)) throw new Error('Repeated exception.');
        requested.set(id, reason);
    }
    const all = store.write(() => store.allMarks());
    const locations = locateMany(root, all, head),
        fileAt = targetFiles(root, head);
    const items = all.map((m: Mark): Entry => {
        const here = locations.get(m.id)!;
        const target = here.range ? fileAt(here.range.file) : null;
        const round = m.round ?? 1;
        const result = validEvidence(m, here, head);
        const item: Entry = {
            ref: m.id,
            version: m.version,
            round,
            risk: riskOf(m),
            status: m.status,
            evidence:
                result?.evidence?.result === 'failed'
                    ? 'failed'
                    : result?.evidence?.result === 'passed'
                      ? 'passed'
                      : result
                        ? 'pending'
                        : m.history.some((e) => e.evidence || e.action === 'resolve')
                          ? 'expired'
                          : 'missing',
        };
        if (m.deferUntil && m.deferUntil > new Date().toISOString().slice(0, 10)) item.deferred = true;
        if (here.range && target && target.hash === here.sourceHash) {
            item.location = { file: here.range.file, line: here.range.line, blob: target.blob };
            const last = m.history.at(-1);
            if (
                last?.via === 'reviewer' &&
                last.round === round &&
                last.git?.commit === head &&
                last.sourceHash === target.hash
            ) {
                if (
                    m.status === 'resolved' &&
                    last.action === 'resolve' &&
                    last === result &&
                    last.evidence?.source === 'human' &&
                    last.evidence.result === 'passed'
                )
                    item.review = { result: 'passed', by: 'human', round, commit: head };
                const reason = requested.get(m.id);
                if (m.status === 'dismissed' && last.action === 'dismiss' && last.note?.trim() && reason) {
                    item.review = { result: 'dismissed', by: 'human', round, commit: head, base, reason };
                    requested.delete(m.id);
                }
            }
        }
        return item;
    });
    if (requested.size) throw new Error('Exception needs a current, located human dismissal with a recorded reason.');
    if (snapshot(root, baseRef).head !== head) throw new Error('Review snapshot changed.');
    return manifestSchema.parse({
        format: 'todo-tree-review',
        version: 1,
        repository,
        base,
        head,
        scope: 'repository',
        items,
        count: items.length,
    });
}

function blocker(item: Entry, manifest: Manifest) {
    if (!item.location) return 'location-unverified';
    if (item.deferred) return 'deferred';
    const r = item.review;
    if (r && (r.commit !== manifest.head || r.round !== item.round)) return 'stale-review';
    if (item.status === 'dismissed')
        return r?.result === 'dismissed' && r.base === manifest.base ? undefined : 'missing-scoped-reason';
    if (item.evidence === 'expired' || item.evidence === 'failed') return 'evidence-' + item.evidence;
    if (item.status !== 'resolved') return 'awaiting-' + (item.status === 'review' ? 'confirmation' : 'verification');
    if (r?.result !== 'passed' || item.evidence !== 'passed') return 'missing-human-verification';
}
function decode(input: string | undefined) {
    try {
        return input && JSON.parse(input);
    } catch {
        return null;
    }
}
export function checkManifest(
    root: string,
    baseRef: string,
    expectedHead: string,
    file: string | undefined,
    strict: boolean,
    minimum?: string
) {
    if (!file) throw new Error('Required Agent review manifest is missing.');
    let raw: Buffer;
    try {
        const stat = statSync(file);
        if (!stat.isFile() || stat.size > limit) throw Error();
        raw = readFileSync(file);
    } catch {
        throw new Error('Required Agent review manifest is unavailable or too large.');
    }
    const parsed = manifestSchema.safeParse(decode(raw.toString('utf8')));
    if (!parsed.success) throw new Error('Invalid or incomplete Agent review manifest v1.');
    const manifest = parsed.data;
    const { base, head } = snapshot(root, baseRef);
    if (head !== expectedHead || manifest.head !== head || manifest.base !== base)
        throw new Error('Agent review base or target commit mismatch.');
    const sha256 = createHash('sha256').update(raw).digest('hex');
    const authority = trustSchema.safeParse(decode(process.env.TODO_TREE_REVIEW_TRUST));
    const approved = authority.success ? authority.data : undefined;
    const trusted =
        !!approved &&
        approved.repository === manifest.repository &&
        approved.scope === manifest.scope &&
        approved.base === base &&
        approved.head === head &&
        approved.count === manifest.count &&
        approved.sha256 === sha256;
    if (strict && !trusted)
        throw new Error('Untrusted Agent review. Check protected digest, repository, scope, count and commits.');
    const threshold = riskSchema.safeParse(minimum ?? 'critical');
    if (!threshold.success) throw new Error('Invalid Agent review risk threshold.');
    const min = risks[Math.min(risks.indexOf(threshold.data), risks.indexOf(trusted ? approved!.minimum : 'critical'))];
    const fileAt = targetFiles(root, head);
    const findings = [];
    for (const item of manifest.items) {
        if (item.location) {
            const target = fileAt(item.location.file);
            if (!target || target.blob !== item.location.blob || target.lines < item.location.line)
                throw new Error('Agent review position does not match the target commit.');
        }
        if (risks.indexOf(item.risk) < risks.indexOf(min)) continue;
        const reason = blocker(item, manifest);
        if (reason) findings.push({ ref: item.ref, risk: item.risk, reason, location: item.location });
    }
    const outcome = !strict ? 'advisory' : findings.length ? 'blocked' : 'passed';
    return {
        source: trusted ? 'trusted-ci' : 'untrusted',
        outcome,
        strict,
        repository: manifest.repository,
        base,
        head,
        scope: manifest.scope,
        count: manifest.count,
        minimum: min,
        reviewer: trusted ? approved!.reviewer : undefined,
        sha256,
        findings,
    };
}
export type AgentReport = ReturnType<typeof checkManifest>;
export function agentSummary(report: AgentReport) {
    return (
        [
            '## Agent review · ' + report.outcome,
            report.repository + ' · ' + report.scope + ' · ' + report.base + ' → ' + report.head,
            report.source +
                ' · ' +
                (report.reviewer ?? 'unverified reviewer') +
                ' · ' +
                report.count +
                ' marks · ' +
                report.minimum +
                ' or higher',
            ...report.findings.map((i) => '- ' + i.ref + ' · ' + i.risk + ' · ' + i.reason),
        ].join('\n') + '\n'
    );
}
