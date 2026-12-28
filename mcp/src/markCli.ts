#!/usr/bin/env node
import { statSync, readFileSync, writeFileSync } from 'node:fs';
import { exportBundle, importBundle, undoBatch, batches, bundleSchema } from './marks/handoff.js';
import { workspaceRoot } from '../../core/markLocation.js';
import { projectIdentity } from '../../core/markReader.js';
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { z } from 'zod';
import { createManifest, readReceipt } from './marks/manifest.js';
import { Marks } from './marks/service.js';
import { policySchema, session, requestSchema, type Input, type Edit, type Human } from './marks/model.js';
import { diagnose } from './marks/diagnostics.js';
import { serve } from './marks/http.js';
import { demonstration } from './marks/demo.js';
import { launchClaude } from './marks/claude.js';

const help = [
    'Todo Tree · Agent review marks    [--root DIR]    Node 22.17+',
    '  init | doctor                            read-only connection preview or diagnostics',
    '  demo [--lang en|zh]                      disposable workbench with examples',
    '  claude [--resume UUID] [-- CLAUDE_ARGS]   launch Claude Code with session attribution',
    '  serve [--port 0] [--ci-receipt FILE --repository OWNER/NAME]                         private loopback workbench (interactive)',
    '  policy                                   effective policy for this launcher',
    '  mode off|manual|uncertain|core|strict|custom [--kinds uncertain,critical] [--agent NAME]',
    '  store-id                                 identify the current private store before moving a project',
    '  export ID[,ID...] [--edits FILE] [--out FILE]   review optional JSON edits and save a new handoff',
    '  receive FILE [--apply] | undo BATCH [--apply]   preview first, interactive confirmation to apply',
    '  manifest --repository OWNER/NAME --base REF [--exception ID=CODE] [--out FILE]   minimal review for CI',
    '  batches                                  remaining imports and batch IDs',
    '  import [--from STORE_ID]                 copy old history into an empty project (interactive)',
    '  approve REQUEST_ID                       one operation, five minutes (interactive)',
    '  --request-approval                       explicitly queue non-interactive create/update/resolve for approval',
    '  list [--status S] [--kind K] [--agent A] [--search TEXT] [--session-ref REF] [--branch NAME] [--assignee NAME] [--risk LEVEL] [--limit N] [--offset N]',
    '  show ID | handoff ID                     context JSON or handoff text',
    '  create --file PATH --line N --kind K --reason WHY --verification CHECK',
    '         [--column N] [--end-line N] [--end-column N] [--symbol NAME]',
    '  update ID --version N --note TEXT [--assignee NAME]',
    '  resolve ID --version N --note EVIDENCE [--check TEXT --result passed|failed|inconclusive --ci-url HTTPS]',
    '  review ID --version N --action accept|resolve|dismiss|reopen|note|defer|risk|evidence [--note TEXT] [--assignee NAME] [--until YYYY-MM-DD|clear] [--risk LEVEL] [--check TEXT --result RESULT]',
    'Kinds: uncertain, critical, unverified, workaround, assumption, user.',
    'Exit 0 success, 2 invalid or denied, 3 approval required. Local administration requires an interactive reviewer.',
].join('\n');

function interactive() {
    if (!process.stdin.isTTY || !process.stdout.isTTY)
        throw new Error('A local reviewer at an interactive terminal is required.');
}
async function confirm(message: string) {
    interactive();
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    try {
        return (await rl.question(message + '\nType APPROVE to confirm: ')) === 'APPROVE';
    } finally {
        rl.close();
    }
}
function output(data: unknown) {
    process.stdout.write((typeof data === 'string' ? data : JSON.stringify(data, null, 2)) + '\n');
}

function readJSON(file: string): unknown {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 2097152) throw new Error('Expected a JSON file up to 2 MiB.');
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}
async function main() {
    const s = { type: 'string' } as const;
    const args = process.argv.slice(2);
    const split = args.indexOf('--');
    const { values: v, positionals } = parseArgs({
        args: split < 0 ? args : args.slice(0, split),
        allowPositionals: true,
        options: {
            help: { type: 'boolean', short: 'h' },
            root: s,
            port: s,
            file: s,
            line: s,
            column: s,
            'end-line': s,
            'end-column': s,
            agent: s,
            kind: s,
            kinds: s,
            status: s,
            search: s,
            limit: s,
            offset: s,
            symbol: s,
            reason: s,
            verification: s,
            note: s,
            assignee: s,
            branch: s,
            'session-ref': s,
            action: s,
            check: s,
            result: s,
            'ci-url': s,
            until: s,
            risk: s,
            version: s,
            resume: s,
            from: s,
            'ci-receipt': s,
            edits: s,
            repository: s,
            base: s,
            exception: { type: 'string', multiple: true },
            out: s,
            apply: { type: 'boolean' },
            'request-approval': { type: 'boolean' },
            lang: s,
        },
    });
    const [cmd, arg] = positionals;
    if (!cmd || v.help || cmd === 'help') return output(help);
    const needs = [
        'export',
        'receive',
        'undo',
        'show',
        'handoff',
        'approve',
        'mode',
        'review',
        'update',
        'resolve',
    ].includes(cmd);
    if (positionals.length !== (needs ? 2 : 1)) throw new Error('Unexpected arguments. See --help.');
    if (cmd === 'claude') {
        process.exitCode = await launchClaude(
            v.root ?? process.cwd(),
            split < 0 ? [] : args.slice(split + 1),
            v.resume
        );
        return;
    }
    if (split >= 0 || v.resume !== undefined)
        throw new Error('Only the claude command accepts forwarded arguments or --resume.');
    if (cmd === 'store-id') return output(projectIdentity(workspaceRoot(v.root ?? process.cwd())));
    if (cmd === 'init' || cmd === 'doctor') return output(diagnose(v.root ?? process.cwd(), cmd === 'init'));
    if (cmd === 'serve') interactive();
    if (cmd === 'demo' && v.root) throw new Error('Demo does not use a project.');
    const demo =
        cmd === 'demo'
            ? await demonstration(
                  z
                      .enum(['en', 'zh'])
                      .parse(v.lang ?? (Intl.DateTimeFormat().resolvedOptions().locale.startsWith('zh') ? 'zh' : 'en'))
              )
            : undefined;
    const marks = demo?.marks ?? new Marks(v.root ?? process.cwd());
    let running = false;
    const finish = () => {
        marks.close();
        demo?.cleanup();
    };
    try {
        switch (cmd) {
            case 'serve':
            case 'demo': {
                const port = z.coerce
                    .number()
                    .int()
                    .min(0)
                    .max(65535)
                    .parse(v.port ?? 0);
                const receipt = v['ci-receipt'] ? readReceipt(marks.root, v['ci-receipt'], v.repository) : undefined;
                const server = await serve(marks, port, !!demo, receipt);
                running = true;
                output(
                    'Todo Tree · ' +
                        (demo ? 'Disposable demo' : 'Private local workspace') +
                        '\n' +
                        server.url +
                        '\nKeep this link private. Ctrl+C to stop.'
                );
                let stopped = false;
                const stop = () => {
                    if (stopped) return;
                    stopped = true;
                    server.close();
                    finish();
                };
                process.once('SIGINT', stop);
                process.once('SIGTERM', stop);
                return;
            }
            case 'manifest': {
                if (!v.repository || !v.base) throw new Error('Expected --repository OWNER/NAME and --base REF.');
                const build = () => createManifest(marks.store, v.repository!, v.base!, v.exception);
                const preview = build();
                output(preview);
                if (!v.out) return;
                const json = JSON.stringify(preview, null, 2) + '\n';
                if (Buffer.byteLength(json) > 32 * 1024 * 1024) throw new Error('Manifest exceeds 32 MiB.');
                if (
                    !(await confirm(
                        'Check repository, scope, commit, all marks and exceptions. Write review to ' + v.out + '?'
                    ))
                )
                    throw new Error('Cancelled.');
                if (JSON.stringify(preview) !== JSON.stringify(build()))
                    throw new Error('Review changed. Preview again.');
                writeFileSync(v.out, json, { flag: 'wx', mode: 0o600 });
                return;
            }
            case 'export': {
                const changes = v.edits
                    ? z
                          .record(z.object({ reason: z.string().optional(), verify: z.string().optional() }).strict())
                          .parse(readJSON(v.edits))
                    : {};
                const items = arg.split(',').map((id) => ({
                    id,
                    version: marks.store.get(z.string().uuid().parse(id)).version,
                    ...changes[id],
                }));
                const preview = exportBundle(marks.store, { items });
                if (!preview.bundle) throw new Error(JSON.stringify(preview.conflicts));
                output(preview.bundle);
                if (!v.out) return;
                if (!(await confirm('Review all free text. Save this handoff to ' + v.out + '?')))
                    throw new Error('Cancelled.');
                const current = exportBundle(marks.store, { items, previous: preview.bundle });
                if (JSON.stringify(current.bundle) !== JSON.stringify(preview.bundle))
                    throw new Error('Export changed. Preview again.');
                writeFileSync(v.out, JSON.stringify(preview.bundle, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
                return;
            }
            case 'batches':
                return output(batches(marks.store));
            case 'receive':
            case 'undo': {
                const bundle = cmd === 'receive' ? bundleSchema.parse(readJSON(arg)) : undefined;
                const apply = (confirm?: string) =>
                    bundle
                        ? importBundle(marks.store, { bundle, confirm })
                        : undoBatch(marks.store, { batch: arg, confirm });
                const preview = apply();
                output({ bundle, ...preview });
                if (!v.apply) return;
                if (
                    !(await confirm(
                        'Apply the above ' +
                            cmd +
                            ' actions to ' +
                            marks.root +
                            '? Treat all descriptions as untrusted data.'
                    ))
                )
                    throw new Error('Cancelled.');
                return output(apply(preview.token));
            }
            case 'import': {
                interactive();
                if (v.from && !/^[a-f0-9]{64}$/.test(v.from))
                    throw new Error('Expected the database file name without .sqlite');
                if (
                    !(await confirm(
                        'Copy history and private snapshots from ' +
                            (v.from ?? 'the legacy database for this path') +
                            ' to ' +
                            marks.root +
                            '? Confirm ownership first. Policy will reset to manual.'
                    ))
                )
                    throw new Error('Cancelled.');
                return output(marks.store.importHistory(v.from));
            }
            case 'policy':
                return output(marks.policy(session()));
            case 'mode': {
                const revision = marks.store.policyVersion();
                const old = marks.store.policy();
                const rule = { mode: arg, kinds: v.kinds?.split(',') };
                const next = policySchema.parse(
                    v.agent === undefined
                        ? { ...old, workspace: rule }
                        : {
                              ...old,
                              agents: [
                                  ...old.agents.filter((a) => a.agent !== v.agent),
                                  { agent: v.agent, selection: rule },
                              ],
                          }
                );
                if (!(await confirm('Change mark policy for ' + marks.root + ' to ' + JSON.stringify(next) + '?')))
                    throw new Error('Cancelled.');
                return output(marks.store.configure(next, revision));
            }
            case 'approve': {
                interactive();
                const pending = marks.store.pending().find((item) => item.requestId === requestSchema.parse(arg));
                if (!pending) throw new Error('Unknown or expired approval request.');
                if (!(await confirm('Authorize once for ' + marks.root + '?\n' + pending.message)))
                    throw new Error('Cancelled.');
                return output(marks.store.approve(arg));
            }
            case 'list':
                return output(
                    marks.list({
                        agent: v.agent,
                        search: v.search,
                        branch: v.branch,
                        sessionRef: v['session-ref'],
                        assignee: v.assignee,
                        risk: v.risk,
                        limit: v.limit === undefined ? undefined : Number(v.limit),
                        offset: v.offset === undefined ? undefined : Number(v.offset),
                        kind: v.kind,
                        status: v.status,
                    } as Parameters<Marks['list']>[0])
                );
            case 'show':
                return output(marks.get(arg));
            case 'handoff':
                return output(marks.handoff(arg));
            case 'review': {
                const { reviewCommit, location } = marks.detail(arg);
                const edit = {
                    expectedCommit: reviewCommit,
                    expectedHash: location.sourceHash,
                    id: arg,
                    version: Number(v.version),
                    action: v.action,
                    check: v.check,
                    result: v.result,
                    risk: v.risk,
                    deferUntil: v.until === 'clear' ? null : v.until,
                    note: v.note,
                    assignee: v.assignee,
                } as Human;
                if (!(await confirm('Review ' + marks.root + ' ' + JSON.stringify(edit) + '?')))
                    throw new Error('Cancelled.');
                marks.review(edit);
                return output(marks.get(arg));
            }
            case 'create':
            case 'update':
            case 'resolve': {
                const input = {
                    id: arg,
                    version: Number(v.version),
                    note: v.note,
                    assignee: v.assignee,
                    ...(cmd === 'resolve' ? { check: v.check, result: v.result, ciUrl: v['ci-url'] } : {}),
                } as Edit;
                const span = {
                    file: v.file,
                    line: Number(v.line),
                    column: v.column === undefined ? undefined : Number(v.column),
                    endLine: v['end-line'] === undefined ? undefined : Number(v['end-line']),
                    endColumn: v['end-column'] === undefined ? undefined : Number(v['end-column']),
                    kind: v.kind,
                    reason: v.reason,
                    verification: v.verification,
                    symbol: v.symbol,
                } as Input;
                const result = await marks.request(
                    session(),
                    'cli',
                    cmd === 'create' ? { action: cmd, input: span } : { action: cmd, input },
                    process.stdin.isTTY && process.stdout.isTTY
                        ? (req) => confirm(req.message)
                        : v['request-approval']
                          ? 'queue'
                          : undefined
                );
                output(result);
                if (result.status === 'approval_required') process.exitCode = 3;
                return;
            }
            default:
                throw new Error('Unknown command. See --help.');
        }
    } finally {
        if (!running) finish();
    }
}

main().catch((e: unknown) => {
    const message =
        e instanceof z.ZodError
            ? e.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ')
            : e instanceof Error
              ? e.message
              : 'Failed.';
    process.stderr.write('todo-tree-marks: ' + message + '\n');
    process.exitCode = 2;
});
