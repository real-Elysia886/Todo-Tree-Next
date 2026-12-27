import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdirSync, writeFileSync, mkdtempSync, rmSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawnSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { getAgentContext } from '../src/scanner.js';
import { loadConfig } from '../src/config.js';
import { reviewSnapshot } from '../src/reviewSnapshot.js';
import { evaluate } from '../../core/policy.js';
import { FileWatcher } from '../src/watcher.js';

let dir: string, root: string;
const entry = resolve('dist/mcp/src/index.js'),
    check = resolve('dist/mcp/src/check.js');
function git(...args: string[]) {
    return execFileSync(
        'git',
        [
            '-c',
            'core.autocrlf=false',
            '-c',
            'user.name=Fixture',
            '-c',
            'user.email=fixture@example.invalid',
            '-c',
            'commit.gpgSign=false',
            ...args,
        ],
        {
            cwd: root,
            windowsHide: true,
            encoding: 'utf8',
            env: {
                ...process.env,
                GIT_AUTHOR_DATE: '2005-01-01T00:00:00Z',
                GIT_COMMITTER_DATE: '2005-01-01T00:00:00Z',
            },
        }
    );
}
const write = (file: string, data: string) => writeFileSync(join(root, file), data);
beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'ttn-review-')));
    root = join(dir, 'vendor-parent', 'sub');
    mkdirSync(join(root, '.todo-tree'), { recursive: true });
    vi.stubEnv('TODO_TREE_MARK_HOME', join(dir, 'state'));
    vi.stubEnv('TODO_TREE_TAGS', undefined);
    vi.stubEnv('TODO_TREE_CONFIG', undefined);
    git('init', '-q', '-b', 'main', join(root, '..'));
});
afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

it('binds config to an unborn index or HEAD in a subdirectory, handles delete and explicit override', async () => {
    const cfg = '.todo-tree/config.json';
    write(cfg, '{"tags":["REVIEW"]}');
    write('app.ts', '// REVIEW P0 check');
    git('add', '.');
    write(cfg, '{invalid');
    expect(evaluate(await reviewSnapshot(root)).findings).toHaveLength(1);
    git('commit', '-qm', 'base');
    git('checkout', '-qb', 'topic');
    write('app.ts', '// REVIEW P0 another');
    git('add', 'app.ts');
    git('commit', '-qm', 'next');
    expect(evaluate(await reviewSnapshot(root, 'main')).findings).toHaveLength(1);
    git('add', cfg);
    await expect(reviewSnapshot(root)).rejects.toThrow();
    const explicit = join(dir, 'override.json');
    writeFileSync(explicit, '{"tags":["TODO"]}');
    vi.stubEnv('TODO_TREE_CONFIG', explicit);
    expect((await reviewSnapshot(root)).configuration.source).toBe('explicit');
    vi.stubEnv('TODO_TREE_CONFIG', undefined);
    git('rm', '-fq', cfg);
    mkdirSync(join(root, '.todo-tree'), { recursive: true });
    write(cfg, '{"tags":["FIXME"]}');
    write('app.ts', '// TODO P0 third');
    git('add', 'app.ts');
    expect(evaluate(await reviewSnapshot(root)).findings).toHaveLength(1);
    await expect(reviewSnapshot(root, '')).rejects.toThrow('Invalid');
}, 30000);

it.each(['ordinary', 'vendor-parent'])(
    'uses real MCP, CLI and Rust results under %s for the same multi-hit task list and relative query',
    async (parent) => {
        if (parent === 'ordinary') {
            root = join(dir, parent, 'sub');
            mkdirSync(root, { recursive: true });
            git('init', '-q', '-b', 'main', join(root, '..'));
        }
        const client = new Client({ name: 'review', version: '1' });
        try {
            const line = 'calc(); /* TODO P3 @one */ work(); // FIXME P0 @two';
            write('app.ts', line + '\n- [X] // TODO P0 @done\n');
            git('add', '.');
            await client.connect(
                new StdioClientTransport({
                    command: process.execPath,
                    args: [entry, root],
                    env: { TODO_TREE_MARK_HOME: join(dir, 'state') },
                    cwd: root,
                })
            );
            const invoke = async (name: string, args: Record<string, unknown>) => {
                const result = await client.callTool({ name, arguments: args });
                const body = (result.content as { text: string }[])[0].text;
                expect(result.isError, body).not.toBe(true);
                return JSON.parse(body);
            };
            const cli = (query: string) =>
                spawnSync(process.execPath, [check, '--root', root, '--staged', '--format', 'json', '--query', query], {
                    encoding: 'utf8',
                    windowsHide: true,
                });
            const query = 'is:urgent -path:vendor owner:two';
            const report = await invoke('review_todo_changes', { scope: 'staged', query });
            const command = cli(query);
            expect((await client.callTool({ name: 'scan_workspace', arguments: { tags: ['  '] } })).isError).toBe(true);
            expect(command.status, command.stderr).toBe(1);
            expect(JSON.parse(command.stdout).findings).toEqual(report.findings);
            expect(report.findings).toHaveLength(1);
            expect(report.findings[0]).toMatchObject({
                task: '// FIXME P0 @two',
                line: 1,
                column: line.indexOf('//') + 1,
            });
            expect(report.added.slice(0, 2).map((item: { column: number }) => item.column)).toEqual([
                line.indexOf('/*') + 1,
                line.indexOf('//') + 1,
            ]);
            const filtered = await invoke('filter_todos', { query });
            expect(filtered.map((f: { column: number }) => f.column)).toEqual([report.findings[0].column]);
            expect(await invoke('filter_todos', { query: 'text:calc' })).toHaveLength(0);
            expect(cli('text:calc').status).toBe(0);
            expect(cli('is:urgnt').status).toBe(2);
            expect(cli('due:2025-02-29').status).toBe(2);
            expect(cli('')).toMatchObject({ status: 1 });
            expect(
                (
                    await client.callTool({
                        name: 'review_todo_changes',
                        arguments: { scope: 'staged', query: 'is:urgnt' },
                    })
                ).isError
            ).toBe(true);
            expect((await client.callTool({ name: 'clear_annotations', arguments: {} })).isError).toBe(true);
            expect((await invoke('get_agent_context', { schemaVersion: 1 })).schemaVersion).toBe(1);
            const context = await invoke('get_agent_context', {});
            expect(context.summary).toMatchObject({ total: 3, highPriority: 1 });
            expect(context.items.map((i: { assignee: string }) => i.assignee)).toEqual(['two', 'one', 'done']);
            expect(new Set(context.items.map((i: { id: string }) => i.id)).size).toBe(3);
            write('app.ts', '- [ ] TODO P0 pending\n- [x] TODO P0 done\n- [X] // TODO P0 done\n- [ ] other\n');
            for (const [tags, count] of [
                [['TODO'], 1],
                [['[ ]', '[x]'], 4],
                [['[ ]', '[x]', 'TODO'], 4],
            ] as const) {
                git('add', 'app.ts');
                const snapshot = await reviewSnapshot(root, undefined, [...tags]);
                expect(snapshot.added).toHaveLength(count);
                expect(evaluate(snapshot).findings).toHaveLength(1);
                const list = await invoke('filter_todos', { query: '', tags });
                expect(list).toHaveLength(count);
                expect(await invoke('filter_todos', { query: 'is:urgent', tags })).toHaveLength(1);
            }
        } finally {
            await client.close();
        }
    },
    45000
);

it('tracks the pre-rename source, omits new and shallow-boundary ages, follows history after commit', async () => {
    write('before.ts', '// TODO P1 @old\n');
    git('add', '.');
    git('commit', '-qm', 'created');
    for (let i = 0; i < 5; i++) git('commit', '--allow-empty', '-qm', 'next');
    const scan = async (dir = root) => (await getAgentContext(dir, loadConfig(dir))).items;
    git('mv', 'before.ts', 'after.ts');
    expect((await scan())[0].ageDays).toBeGreaterThan(1000);
    git('commit', '-qm', 'moved');
    write('before.ts', '// TODO P0 @new\n');
    git('add', '.');
    const current = await scan();
    expect(current.find((i) => i.assignee === 'new')?.ageDays).toBeUndefined();
    expect(current.find((i) => i.assignee === 'old')?.ageDays).toBeGreaterThan(1000);
    const copy = join(dir, 'shallow');
    git('clone', '-q', '--depth=1', pathToFileURL(join(root, '..')).href, copy);
    const shallow = await scan(join(copy, 'sub'));
    expect(shallow).toHaveLength(1);
    expect(shallow[0].ageDays).toBeUndefined();
}, 30000);

it('keeps creation time across a deep, multi-day rename chain', async () => {
    // fast-import constructs a long history without spawning a process per commit.
    const source = '// TODO P1 @old\n';
    const stream = ['blob', 'mark :1', 'data ' + Buffer.byteLength(source), source];
    const epoch = 1104537600;
    const depth = 1200;
    for (let i = 0; i <= depth; i++) {
        stream.push(
            'commit refs/heads/main',
            'mark :' + (i + 2),
            'committer Fixture <test@example.org> ' + (epoch + i * 86400) + ' +0000',
            'data 3',
            'log'
        );
        if (i) stream.push('from :' + (i + 1));
        if (!i) stream.push('M 100644 :1 sub/old.ts');
        if (i === depth) stream.push('R sub/old.ts sub/new.ts');
        stream.push('');
    }
    stream.push('done', '');
    execFileSync('git', ['fast-import', '--quiet'], {
        cwd: join(root, '..'),
        input: stream.join('\n'),
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
    });
    git('restore', '--source=HEAD', '--staged', '--worktree', '.');
    const items = (await getAgentContext(root, loadConfig(root))).items;
    expect(items).toHaveLength(1);
    expect(items[0].relativePath).toBe('new.ts');
    expect(Math.abs(items[0].ageDays! - Math.floor((Date.now() / 1000 - epoch) / 86400))).toBeLessThanOrEqual(1);
}, 30000);

it('sends a UTC day change notification', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    try {
        vi.setSystemTime(new Date('2025-03-01T23:59:59.600Z'));
        const notify = vi.fn(),
            watcher = new FileWatcher(root, notify);
        try {
            await watcher.start();
            await vi.advanceTimersByTimeAsync(1500);
            expect(notify).toHaveBeenCalledWith('agent-context');
        } finally {
            await watcher.stop();
        }
    } finally {
        vi.useRealTimers();
    }
}, 10000);

it.each([false, true])(
    'releases subscribed stdio on EOF, active scan %s',
    async (active) => {
        write('app.ts', '// TODO closed\n'.repeat(5000));
        const server = spawn(process.execPath, [entry, root], { cwd: root, windowsHide: true, stdio: 'pipe' });
        const closed = once(server, 'close');
        server.stderr.resume();
        const send = (id: number, method: string, params: unknown) =>
            server.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
        const uri = 'todo-tree://agent-context/' + encodeURIComponent(root);
        let pending = '',
            timer: NodeJS.Timeout | undefined;
        try {
            const ready = new Promise<void>((resolve, reject) => {
                timer = setTimeout(() => reject(Error('Subscription timeout')), 9000);
                server.stdout.on('data', (data) => {
                    pending += data.toString();
                    for (let n = pending.indexOf('\n'); n !== -1; n = pending.indexOf('\n')) {
                        const row = JSON.parse(pending.slice(0, n));
                        pending = pending.slice(n + 1);
                        if (row.error) reject(Error(row.error.message));
                        else if (row.id === 1) send(2, 'resources/subscribe', { uri });
                        else if (row.id === 2) resolve();
                    }
                });
            });
            send(1, 'initialize', {
                protocolVersion: '2025-06-18',
                clientInfo: { name: 'fixture', version: '1' },
                capabilities: {},
            });
            await ready;
            clearTimeout(timer);
            if (active) send(3, 'resources/read', { uri });
            server.stdin.end();
            const [status] = await Promise.race([
                closed,
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(Error('Worker remained after EOF')), 3000);
                }),
            ]);
            expect(status).toBe(0);
        } finally {
            clearTimeout(timer);
            if (server.exitCode === null) server.kill();
            await closed;
        }
    },
    16000
);
