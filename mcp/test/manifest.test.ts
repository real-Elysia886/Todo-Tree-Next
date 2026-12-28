import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { digest } from '../../core/markLocation.js';
import { Marks } from '../src/marks/service.js';
import { session } from '../src/marks/model.js';
import { createManifest, checkManifest, readReceipt, type Manifest } from '../src/marks/manifest.js';

const repository = 'test/review';
let work: string, ci: string, base: string, file: string, dir: string, m: Marks;
const client = session('private-client', { TODO_TREE_CONVERSATION_ID: 'private-conversation' });
function git(cwd: string, ...args: string[]) {
    return execFileSync(
        'git',
        ['-c', 'user.name=Test', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false', ...args],
        { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' }
    ).trim();
}
function commit(root: string) {
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'fixture');
    return git(root, 'rev-parse', 'HEAD');
}
beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'review-')));
    work = join(dir, 'work');
    ci = join(dir, 'isolated');
    file = join(dir, 'review.json');
    mkdirSync(work);
    git(work, 'init', '-q', '-b', 'main');
    writeFileSync(join(work, 'before.txt'), 'a');
    base = commit(work);
    writeFileSync(join(work, 'refund.ts'), 'function refund(){\n  retry();\n}\n');
    commit(work);
    git(dir, 'clone', '-q', '--no-hardlinks', work, ci);
    vi.stubEnv('TODO_TREE_MARK_HOME', join(dir, 'private'));
    m = new Marks(work);
    m.store.configure({ workspace: { mode: 'strict' }, agents: [], snapshots: true });
});
afterEach(() => {
    m.close();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
});
async function add(kind: 'critical' | 'uncertain' = 'critical') {
    const r = await m.request(client, 'mcp', {
        action: 'create',
        input: { file: 'refund.ts', line: 2, kind, reason: 'private-reason', verification: 'private-step' },
    });
    if (r.status !== 'created') throw Error(r.status);
    return r.mark.id;
}
function trust(manifest: Manifest) {
    const raw = JSON.stringify(manifest);
    writeFileSync(file, raw);
    const { head, count } = manifest;
    return { repository, base, head, scope: 'repository', count, sha256: digest(raw), reviewer: 'owner' };
}
function run(args: string[], authority?: object, format = 'json') {
    const r = spawnSync(
        process.execPath,
        [resolve('dist/mcp/src/check.js'), '--base', base, '--format', format, ...args],
        {
            cwd: ci,
            encoding: 'utf8',
            windowsHide: true,
            env: {
                ...process.env,
                TODO_TREE_MARK_HOME: join(dir, 'absent'),
                TODO_TREE_REVIEW_TRUST: authority ? JSON.stringify(authority) : undefined,
            },
        }
    );
    expect(r.stderr).not.toContain(dir);
    return r;
}
const flags = () => ['--agent-manifest', file, '--agent-strict'];
const build = () => createManifest(m.store, repository, base);
function verify(items: Manifest) {
    const a = trust(items);
    const r = run(flags(), a);
    expect(r.stderr).toBe('');
    return r;
}

it('isolated CLI distinguishes a trusted empty review, a missing report, a forged approval and stale targets', async () => {
    const empty = build();
    const approved = trust(empty);
    expect(run(flags(), approved).status).toBe(0);
    expect(run(['--agent-strict'], approved).status).toBe(2);
    expect(run(flags()).status).toBe(2);
    expect(run(flags(), { ...approved, repository: 'elsewhere/review' }).status).toBe(2);
    expect(run(flags(), { ...approved, count: 1 }).status).toBe(2);
    expect(run(flags(), { ...approved, scope: 'partial' }).status).toBe(2);
    const id = await add();
    const original = build();
    const authorized = trust(original);
    writeFileSync(file, JSON.stringify(empty));
    expect(run(flags(), authorized).status).toBe(2);
    expect(verify(original).status).toBe(1);
    const advisory = run(flags().slice(0, 2));
    expect(advisory.status).toBe(0);
    expect(JSON.parse(advisory.stdout).agent.outcome).toBe('advisory');
    expect(JSON.parse(run([]).stdout)).not.toHaveProperty('agent');
    expect(JSON.stringify(original)).not.toMatch(
        /private-|reason|verification|sourceHash|retry|snapshot|conversation|sqlite/
    );
    expect(JSON.stringify(original)).not.toContain(dir);
    await m.request(client, 'mcp', {
        action: 'resolve',
        input: {
            id,
            version: 1,
            note: 'private-note',
            result: 'passed',
            check: 'private-check',
            ciUrl: 'https://ci.example.invalid/run',
        },
    });
    expect(verify(build()).status).toBe(1);
    m.review({ id, version: 2, action: 'resolve', note: 'private-decision' });
    const good = build();
    const passed = verify(good);
    expect(passed.status).toBe(0);
    const receipt = join(dir, 'receipt.json');
    const issued = run([...flags(), '--agent-receipt', receipt], trust(good));
    expect(issued.status).toBe(0);
    vi.stubEnv('TODO_TREE_CI_RECEIPT_SHA256', '0'.repeat(64));
    expect(() => readReceipt(work, receipt, repository)).toThrow('digest');
    vi.stubEnv('TODO_TREE_CI_RECEIPT_SHA256', issued.stderr.match(/[a-f0-9]{64}/)![0]);
    expect(readReceipt(work, receipt, repository)).toMatchObject({ outcome: 'passed', blocked: 0, count: 1 });
    expect(() => readReceipt(work, receipt, 'other/repo')).toThrow('scope');
    expect(JSON.parse(passed.stdout).agent).toMatchObject({
        outcome: 'passed',
        source: 'trusted-ci',
        reviewer: 'owner',
    });
    expect(JSON.stringify(good)).not.toMatch(/private-|https:/);
    writeFileSync(join(ci, 'extra'), 'later');
    commit(ci);
    expect(run(flags(), trust(good)).status).toBe(2);
    writeFileSync(join(work, 'extra'), 'later');
    commit(work);
    expect(build().items[0].evidence).toBe('expired');
}, 60000);
it('blocks unverified, accepted, deferred, stale or unlocated risks and emits only reliable SARIF locations', async () => {
    const id = await add();
    const item = build();
    const sarif = JSON.parse(run(flags(), trust(item), 'sarif').stdout).runs[0];
    expect(sarif.results[0].locations[0].physicalLocation.region.startLine).toBe(2);
    m.review({ id, version: 1, action: 'accept' });
    expect(verify(build()).status).toBe(1);
    m.review({ id, version: 2, action: 'defer', deferUntil: '2080-01-01' });
    expect(verify(build()).status).toBe(1);
    writeFileSync(join(work, 'refund.ts'), 'moved');
    const missing = build();
    expect(missing.items[0].location).toBeUndefined();
    const result = run(flags(), trust(missing), 'sarif');
    expect(result.status).toBe(1);
    const summary = JSON.parse(result.stdout).runs[0];
    expect(summary.results).toHaveLength(0);
    expect(summary.properties.agent.findings[0].reason).toBe('location-unverified');
    const invalid = structuredClone(item);
    invalid.items[0].location!.line = 200;
    expect(run(flags(), trust(invalid)).status).toBe(2);
    invalid.items[0].location!.file = '../leak';
    expect(run(flags(), trust(invalid)).status).toBe(2);
    writeFileSync(file, '{"format":"todo-tree-handoff"}');
    expect(run(flags()).status).toBe(2);
}, 45000);
it('requires a fresh scoped dismissal and allows stricter thresholds without lowering critical risk', async () => {
    const id = await add();
    expect(() => m.review({ id, version: 1, action: 'risk', risk: 'low' })).toThrow('critical');
    expect(() => m.review({ id, version: 1, action: 'dismiss' })).toThrow('high-risk');
    expect(build().items[0].risk).toBe('critical');
    m.review({ id, version: 1, action: 'dismiss', note: 'owner explanation' });
    expect(verify(build()).status).toBe(1);
    const authorized = createManifest(m.store, repository, base, [id + '=duplicate']);
    expect(verify(authorized).status).toBe(0);
    const invalid = structuredClone(authorized);
    Object.assign(invalid.items[0].review!, { base: authorized.head });
    expect(verify(invalid).status).toBe(1);
    await add('uncertain');
    const complete = createManifest(m.store, repository, base, [id + '=duplicate']);
    vi.stubEnv('TODO_TREE_REVIEW_TRUST', JSON.stringify({ ...trust(complete), minimum: 'normal' }));
    expect(checkManifest(ci, base, complete.head, file, true, 'critical').outcome).toBe('blocked');
}, 30000);
