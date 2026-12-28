import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Marks } from '../src/marks/service.js';
import { session } from '../src/marks/model.js';
import { currentLocation, track } from '../src/marks/tracking.js';
import { pathToFileURL } from 'node:url';

const code = 'export function refund() {\n  prepare();\n  retry();\n  finish();\n}\n';
const actor = session('test', {});
let base: string, root: string, m: Marks, id: string;
function git(...args: string[]) {
    return execFileSync(
        'git',
        ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgSign=false', ...args],
        { cwd: root, windowsHide: true, stdio: 'pipe' }
    );
}
function commit() {
    git('add', '-A');
    git('commit', '-qm', 'fixture');
}
function write(file: string, body = code) {
    writeFileSync(join(root, file), body);
}
async function create(repo = true) {
    if (repo) {
        git('init', '-q');
        commit();
    }
    m = new Marks(root);
    m.store.configure({ workspace: { mode: 'strict' }, snapshots: false, agents: [] });
    const r = await m.request(actor, 'mcp', {
        action: 'create',
        input: { file: 'refund.ts', line: 3, kind: 'critical', reason: 'Retry', verification: 'Only once' },
    });
    if (r.status !== 'created') throw Error(r.status);
    id = r.mark.id;
}
beforeEach(() => {
    base = realpathSync(mkdtempSync(join(tmpdir(), 'tracking-')));
    root = join(base, 'a');
    mkdirSync(root);
    vi.stubEnv('TODO_TREE_MARK_HOME', join(base, 'private'));
    write('refund.ts');
});
afterEach(() => {
    m?.close();
    vi.unstubAllEnvs();
    rmSync(base, { recursive: true, force: true, maxRetries: 4 });
});
it('follows an insertion and a reordered unique block, rejects changed context and repeated code', async () => {
    await create();
    for (const pre of ['// new\n', 'function earlier() {}\n\n']) {
        write('refund.ts', pre + code);
        expect(m.get(id).location.range?.line).toBe(3 + pre.split('\n').length - 1);
    }
    write('refund.ts', code + code);
    expect(m.get(id).tracking.state).toBe('uncertain');
    write('refund.ts', 'function refund(){\nwrong();\n  retry();\n}');
    expect(m.get(id).tracking.state).toBe('uncertain');
});
it('follows an actual block swap but cannot retarget the same lines to another declaration', async () => {
    const other = 'export function audit() {\n  audit();\n}\n';
    write('refund.ts', code + other);
    await create();
    write('refund.ts', other + code);
    expect(m.get(id).location.range?.line).toBe(6);
    write('refund.ts', other + code.replace('refund()', 'unrelated()'));
    expect(m.get(id).tracking.state).toBe('uncertain');
    expect(m.get(id).location.range).toBeUndefined();
    expect(m.get(id).anchor.file).toBe('refund.ts');
});
it('suggests one Git rename without rebinding, rechecks the exact candidate and starts another round', async () => {
    await create();
    git('mv', 'refund.ts', 'moved.ts');
    commit();
    const { tracking } = m.detail(id);
    expect(tracking.state).toBe('candidate');
    expect(tracking.basis).toEqual(expect.arrayContaining(['git-rename', 'blob', 'symbol']));
    expect(m.get(id).anchor.file).toBe('refund.ts');
    expect(JSON.stringify(m.get(id))).not.toContain('sourceHash');
    const change = {
        id,
        version: 1,
        action: 'reanchor' as const,
        range: tracking.candidate!.range,
        expectedHash: tracking.candidate!.sourceHash,
    };
    write('copy.ts');
    expect(m.get(id).tracking.state).toBe('uncertain');
    expect(() => m.review(change)).toThrow('Candidate');
    rmSync(join(root, 'copy.ts'));
    write('moved.ts', code + '//stale');
    expect(() => m.review(change)).toThrow('Candidate');
    write('moved.ts');
    m.review(change);
    expect(m.get(id)).toMatchObject({ round: 2, anchor: { file: 'moved.ts' }, status: 'open' });
    expect(m.get(id).history?.at(-1)?.previous?.file).toBe('refund.ts');
}, 20000);
it('uses symbol and context after a split, refuses two same-name copies', async () => {
    await create();
    write('refund.ts', 'export const left=1;');
    write('new.ts', '// extracted\n' + code);
    expect(m.get(id).tracking.candidate?.range).toMatchObject({ file: 'new.ts', line: 4 });
    write('second.ts', code + '//also here');
    expect(m.get(id).tracking.state).toBe('uncertain');
});
it('rejects path reuse even with identical content and a shallow clone missing history', async () => {
    await create();
    const item = m.store.get(id);
    git('rm', 'refund.ts');
    commit();
    write('refund.ts');
    commit();
    expect(m.get(id).tracking).toMatchObject({ state: 'uncertain', reason: 'path-reused' });
    await expect(
        m.request(actor, 'mcp', { action: 'resolve', input: { id, version: 1, note: 'ignored' } })
    ).rejects.toThrow('location');
    const shallow = join(base, 'shallow');
    git('clone', '-q', '--depth=1', pathToFileURL(root).href, shallow);
    expect(track(shallow, item, currentLocation(shallow, item)).state).toBe('uncertain');
}, 15000);
it('allows local checks without claiming a commit, never guesses a cross-file match without Git', async () => {
    await create(false);
    m.review({ id, version: 1, action: 'evidence', check: 'manual', result: 'passed' });
    expect(m.get(id).history!.at(-1)?.git?.commit).toBeUndefined();
    renameSync(join(root, 'refund.ts'), join(root, 'moved.ts'));
    expect(m.get(id)).toMatchObject({ verificationState: 'expired', tracking: { reason: 'no-history' } });
});
it('rejects an old context even if the mark version has not changed during an external check', async () => {
    await create();
    const initial = m.get(id);
    const input = {
        id,
        version: 1,
        reviewToken: initial.reviewToken,
        check: 'Replay',
        result: 'passed' as const,
        note: 'Observed one payment',
    };
    expect(input.reviewToken).toMatch(/^[0-9a-f]{64}$/);
    write('refund.ts', '// inserted\n' + code);
    await expect(m.request(actor, 'mcp', { action: 'resolve', input })).rejects.toThrow('target changed');
    write('refund.ts');
    write('extra.ts');
    commit();
    await expect(m.request(actor, 'mcp', { action: 'resolve', input })).rejects.toThrow('target changed');
    expect(m.get(id)).toMatchObject({ version: 1, status: 'open' });
    await m.request(actor, 'mcp', { action: 'resolve', input: { ...input, reviewToken: m.get(id).reviewToken } });
    expect(m.get(id).verificationState).toBe('current');
}, 20000);
it('separates risk, reminder, human decision and agent result, invalidates after a new commit', async () => {
    await create();
    m.review({ id, version: 1, action: 'defer', deferUntil: '2031-03-10' });
    m.review({ id, version: 2, action: 'accept' });
    const input = {
        id,
        version: 3,
        note: 'verified',
        result: 'failed' as const,
        check: 'fixture',
        ciUrl: 'https://ci.example.invalid/run/123',
    };
    await expect(
        m.request(actor, 'mcp', { action: 'resolve', input: { ...input, ciUrl: 'file:///tmp' } })
    ).rejects.toThrow();
    await m.request(actor, 'mcp', { action: 'resolve', input });
    expect(m.get(id)).toMatchObject({
        status: 'review',
        risk: 'critical',
        deferUntil: '2031-03-10',
        verificationState: 'current',
    });
    expect(m.get(id).history?.at(-1)?.evidence).toMatchObject({ source: 'agent', result: 'failed' });
    expect(() => m.review({ id, version: 4, action: 'resolve', note: 'owner' })).toThrow('passing');
    m.review({ id, version: 4, action: 'evidence', result: 'passed', check: 'fixed' });
    expect(() => m.review({ id, version: 4, action: 'resolve' })).toThrow('Stale');
    const shown = m.detail(id);
    write('other.ts');
    commit();
    expect(m.get(id).verificationState).toBe('expired');
    expect(() =>
        m.review({
            id,
            version: 5,
            action: 'evidence',
            result: 'passed',
            check: 'stale window',
            expectedHash: shown.location.sourceHash,
            expectedCommit: shown.reviewCommit,
        })
    ).toThrow('Commit changed');
    expect(() => m.review({ id, version: 5, action: 'resolve', note: 'owner' })).toThrow('expired');
    m.review({ id, version: 5, action: 'reopen' });
    expect(m.get(id).currentEvidence).toBeUndefined();
    expect(m.get(id).history!.filter((e) => e.evidence)).toHaveLength(2);
}, 15000);
