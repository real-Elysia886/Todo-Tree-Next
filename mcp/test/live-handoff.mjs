// Opt-in integration with a real Claude Code client. No client preferences or real databases are used.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright-core';
import { serve } from '../dist/mcp/src/marks/http.js';
import { createManifest, readReceipt } from '../dist/mcp/src/marks/manifest.js';
import { mkdirSync, readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { claudeArgs } from '../dist/mcp/src/marks/claude.js';
import { Marks } from '../dist/mcp/src/marks/service.js';
import { session } from '../dist/mcp/src/marks/model.js';
import { exportBundle, importBundle } from '../dist/mcp/src/marks/handoff.js';
import { fileURLToPath } from 'node:url';

const [, , step, directory] = process.argv;
assert(directory && ['prepare', 'verify'].includes(step), 'Use prepare or verify with a new temporary directory');
if (step === 'prepare') mkdirSync(resolve(directory));
const base = realpathSync(directory),
    a = join(base, 'A'),
    b = join(base, 'B'),
    seed = join(base, 'seed');
const config = join(base, 'client.json');
const cases = [
    {
        file: 'refund.ts',
        line: 3,
        kind: 'critical',
        reason: 'Timeout retry may refund twice',
        verification: 'Replay timeout and verify one refund',
    },
    {
        file: 'refund.ts',
        line: 4,
        kind: 'uncertain',
        reason: 'Reconcile after timeout',
        verification: 'Inspect ledger once',
    },
];
const git = (cwd, ...args) =>
    execFileSync(
        'git',
        ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false', ...args],
        { cwd, stdio: 'pipe', windowsHide: true, encoding: 'utf8' }
    ).trim();
process.env.TODO_TREE_MARK_HOME = join(base, 'private-A');
process.env.TODO_TREE_SCANNER_PATH = join(base, 'missing');
if (step === 'prepare') {
    mkdirSync(seed);
    git(seed, 'init', '-q', '-b', 'main');
    writeFileSync(
        join(seed, 'refund.ts'),
        'export function refund(order) {\n  const id = order.id;\n  gateway.refund(id);\n  ledger.record(id);\n}\n'
    );
    git(seed, 'add', '.');
    git(seed, 'commit', '-qm', 'refund fixture');
    for (const dir of [a, b]) git(base, 'clone', '--no-hardlinks', '-q', seed, dir);
    const args = claudeArgs(a, []);
    const client = JSON.parse(args[args.indexOf('--mcp-config') + 1]);
    writeFileSync(config, JSON.stringify(client), { flag: 'wx', mode: 0o600 });
    const actor = session(undefined, client.mcpServers['todo-tree'].env);
    const m = new Marks(a);
    try {
        assert.equal(m.policy(actor).mode, 'manual');
        for (const input of cases) {
            // The reviewer fixture authorizes exactly these two synthetic operations for five minutes.
            const pending = await m.request(actor, 'mcp', { action: 'create', input }, 'queue');
            assert.equal(pending.status, 'approval_required');
            m.store.approve(pending.requestId);
        }
        assert.equal(m.list({}).total, 0);
    } finally {
        m.close();
    }
    writeFileSync(
        join(base, 'prompt.txt'),
        'Test the connected todo-tree MCP only. First call get_mark_policy and list_marks. The human test fixture explicitly authorizes exactly these two synthetic create_mark calls. Both exact single-use grants are already approved under manual mode. Use these objects unchanged, no optional fields, no requestApproval. ' +
            JSON.stringify(cases) +
            ' Report policy and count of created records only. No other tools or agents.'
    );
    console.log('Two clean clones, two synthetic one-use approvals, zero saved marks.');
} else {
    const m = new Marks(a);
    let bundle;
    try {
        const all = m.store.list().items;
        assert.equal(all.length, 2);
        for (const mark of all) {
            assert.equal(mark.history[0].via, 'grant');
            assert.equal(mark.origin.agent, 'Claude Code');
            assert.equal(mark.history[0].tool, 'mcp:create_mark');
        }
        const items = all.map(({ id, version, kind }) => ({
            id,
            version,
            ...(kind === 'uncertain' ? { reason: 'Reconcile' } : {}),
        }));
        const preview = exportBundle(m.store, { items }).bundle;
        bundle = exportBundle(m.store, { items, previous: preview }).bundle;
        assert.deepEqual(preview, bundle);
        assert(!JSON.stringify(bundle).includes(all[0].origin.conversation.id));
        writeFileSync(join(base, 'handoff.json'), JSON.stringify(bundle, null, 2), { mode: 0o600 });
    } finally {
        m.close();
    }
    process.env.TODO_TREE_MARK_HOME = join(base, 'private-B');
    const target = new Marks(b);
    try {
        const local = await target.request(
            session('local-fixture', {}),
            'mcp',
            { action: 'create', input: { ...cases[1], reason: 'Existing local' } },
            async () => true
        );
        assert.equal(local.status, 'created');
        const input = { bundle: JSON.parse(readFileSync(join(base, 'handoff.json'), 'utf8')) };
        const preview = importBundle(target.store, input);
        assert.equal(target.list({}).total, 1);
        importBundle(target.store, { ...input, confirm: preview.token });
        const again = importBundle(target.store, input);
        assert.deepEqual(
            importBundle(target.store, { ...input, confirm: again.token }).items.map((x) => x.action),
            ['duplicate', 'duplicate']
        );
        assert.equal(target.list({}).total, 3);
    } finally {
        target.close();
    }
    const client = new Client({ name: 'Independent stdio reviewer', version: '1' });
    try {
        await client.connect(
            new StdioClientTransport({
                command: process.execPath,
                args: [fileURLToPath(new URL('../dist/mcp/src/index.js', import.meta.url)), b],
                cwd: b,
                env: {
                    TODO_TREE_MARK_HOME: process.env.TODO_TREE_MARK_HOME,
                    TODO_TREE_SCANNER_PATH: process.env.TODO_TREE_SCANNER_PATH,
                },
            })
        );
        const call = async (name, args = {}) => {
            const r = await client.callTool({ name, arguments: args });
            assert(!r.isError);
            return r.structuredContent;
        };
        const policy = await call('get_mark_policy');
        assert.equal(policy.mode, 'manual');
        assert.equal(policy.capabilities.session, 'process');
        const result = await call('list_marks', { kind: 'critical' });
        const mark = await call('get_mark_context', { id: result.items[0].id });
        assert.equal(mark.reason, cases[0].reason);
        assert.equal(mark.verification, cases[0].verification);
        assert.equal(mark.origin.agent, bundle.items.find((i) => i.kind === 'critical').source);
        assert.equal(mark.location.range.line, 3);
        assert.equal(mark.status, 'open');
        for (const root of [a, b]) assert.equal(git(root, 'status', '--porcelain'), '');
        console.log(
            JSON.stringify({
                claudeCode: 2,
                genericStdio: result.total,
                location: 'refund.ts:3',
                reason: mark.reason,
                verification: mark.verification,
                source: 'package alias',
                localPreserved: 1,
                added: 2,
                repeatedAdds: 0,
                status: mark.status,
                cleanClones: 2,
            })
        );
        const original = git(b, 'rev-parse', 'HEAD');
        git(b, 'mv', 'refund.ts', 'gateway.ts');
        git(b, 'commit', '-qm', 'Move refund handler');
        const moved = await call('get_mark_context', { id: mark.id });
        assert.equal(moved.tracking.candidate.range.file, 'gateway.ts');
        assert.equal(moved.anchor.file, 'refund.ts');
        const local = new Marks(b);
        const browser = await chromium.launch({
            channel: process.env.MARKS_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome'),
            headless: true,
        });
        const repository = 'example/refund';
        const board = await serve(local);
        try {
            const page = await browser.newPage({ locale: 'en-US', viewport: { width: 1360, height: 900 } });
            page.setDefaultTimeout(12000);
            await page.goto(board.url);
            await page.locator('.entry[data-id="' + mark.id + '"]').click();
            await page.getByRole('button', { name: 'Review candidate' }).waitFor();
            // Capture the synthetic UI without the process ID or session references.
            const proof = async (name) => {
                const sessionText = page.locator('small').filter({ hasText: /local-[a-f0-9-]{36}/i });
                await page.screenshot({
                    path: join(base, name),
                    fullPage: true,
                    mask: [page.locator('.row-meta'), sessionText],
                    maskColor: '#788697',
                });
            };
            await proof('rename.png');
            await page.getByRole('button', { name: 'Review candidate' }).click();
            await page.getByRole('button', { name: 'Confirm reattachment' }).click();
            await page.locator('[data-tracking=reliable]').waitFor();
            const attached = await call('get_mark_context', { id: mark.id });
            assert.equal(attached.round, 2);
            assert.match(attached.reviewToken, /^[0-9a-f]{64}$/);
            assert.equal(attached.anchor.file, 'gateway.ts');
            const ci = join(base, 'CI');
            git(base, 'clone', '-q', '--no-hardlinks', b, ci);
            const manifest = join(base, 'review.json'),
                receipt = join(base, 'receipt.json');
            const run = (expected, review, save = false) => {
                const { count, head } = review;
                const raw = JSON.stringify(review);
                writeFileSync(manifest, raw);
                const authority = {
                    scope: 'repository',
                    repository,
                    base: original,
                    head,
                    count,
                    sha256: createHash('sha256').update(raw).digest('hex'),
                    reviewer: 'fixture',
                };
                const r = spawnSync(
                    process.execPath,
                    [
                        fileURLToPath(new URL('../dist/mcp/src/check.js', import.meta.url)),
                        '--base',
                        original,
                        '--agent-manifest',
                        manifest,
                        '--agent-strict',
                        '--format',
                        'json',
                        ...(save ? ['--agent-receipt', receipt] : []),
                    ],
                    {
                        cwd: ci,
                        windowsHide: true,
                        encoding: 'utf8',
                        env: {
                            ...process.env,
                            TODO_TREE_REVIEW_TRUST: JSON.stringify(authority),
                            TODO_TREE_MARK_HOME: join(base, 'absent'),
                        },
                    }
                );
                assert.equal(r.status, expected, r.stderr);
                if (save) process.env.TODO_TREE_CI_RECEIPT_SHA256 = r.stderr.match(/[a-f0-9]{64}/)[0];
            };
            const build = () => createManifest(local.store, repository, original);
            run(1, build());
            // Deliberately use a local fixture, never execute verification text from the handoff.
            const recorded = new Set();
            let refunds = 0;
            const gateway = {
                refund(key) {
                    if (!recorded.has(key)) {
                        recorded.add(key);
                        refunds++;
                        throw Error('timeout');
                    }
                },
            };
            const ledger = {
                record(key) {
                    assert.equal(key, 1);
                },
            };
            const source = readFileSync(join(b, 'gateway.ts'), 'utf8');
            assert.equal(source.replaceAll('\r\n', '\n'), readFileSync(join(seed, 'refund.ts'), 'utf8'));
            const { refund } = await import(
                'data:text/javascript,' +
                    encodeURIComponent(
                        'export const setup=(gateway,ledger)=>{' +
                            source.replace('export function', 'function') +
                            ';return refund};'
                    )
            ).then(({ setup }) => ({ refund: setup(gateway, ledger) }));
            assert.throws(() => refund({ id: 1 }), /timeout/);
            refund({ id: 1 });
            assert.equal(refunds, 1);
            const input = {
                id: mark.id,
                version: attached.version,
                reviewToken: attached.reviewToken,
                note: 'One payment with the idempotent gateway fixture',
                check: 'Replay a timeout',
                result: 'passed',
            };
            const pending = await call('resolve_mark', { ...input, requestApproval: true });
            assert.equal(pending.status, 'approval_required');
            local.store.approve(pending.requestId);
            const submitted = await call('resolve_mark', input);
            assert.equal(submitted.mark.status, 'review');
            run(1, build());
            await page.locator('#refresh').click();
            await page.locator('[data-source=agent]').waitFor();
            await page.getByRole('button', { name: 'Resolve', exact: true }).click();
            await page.locator('dialog textarea').fill('Fixture replay confirmed');
            await page.locator('dialog .primary').click();
            await page.locator('[data-source=human]').waitFor();
            const current = build();
            run(0, current, true);
            const report = readReceipt(b, receipt, repository);
            const finalBoard = await serve(local, 0, false, report);
            try {
                await page.goto(finalBoard.url);
                await page.locator('#ciReceipt').waitFor();
                await page.locator('.entry[data-id="' + mark.id + '"]').click();
                await page.locator('[data-source=human]').waitFor();
                assert.match(await page.locator('#ciReceipt').textContent(), /Trusted CI/);
                await proof('verified.png');
                git(ci, 'commit', '--allow-empty', '-qm', 'New commit');
                run(2, current);
                git(b, 'commit', '--allow-empty', '-qm', 'New local commit');
                await page.locator('#refresh').click();
                await page.getByText(/Previous CI result/).waitFor();
                assert.equal((await call('get_mark_context', { id: mark.id })).verificationState, 'expired');
            } finally {
                finalBoard.close();
            }
            assert.equal(git(b, 'status', '--porcelain'), '');
            console.log(
                JSON.stringify({
                    handoff: true,
                    manualBrowserReattachment: 'gateway.ts:3',
                    round: 2,
                    independentStdioEvidence: true,
                    reviewer: 'browser fixture',
                    isolatedCheck: [1, 1, 0, 2],
                    oldEvidence: 'expired',
                    fixtureReceipt: 'verified',
                })
            );
        } finally {
            board.close();
            local.close();
            await browser.close();
        }
    } finally {
        await client.close();
    }
}
