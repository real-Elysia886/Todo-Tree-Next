import { describe, it, expect } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ResourceUpdatedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

describe('Compiled stdio server and CI command', () => {
    it('separates staged and disk tasks across the client protocol, CLI and resources', async () => {
        const root = mkdtempSync(path.join(os.tmpdir(), 'todo-tree 中文 '));
        const git = (...args: string[]) =>
            execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: root, windowsHide: true });
        const file = path.join(root, 'feature test.ts');
        const cli = (...args: string[]) =>
            spawnSync(process.execPath, [path.resolve('dist/mcp/src/check.js'), '--root', root, ...args], {
                encoding: 'utf8',
                windowsHide: true,
            });
        const client = new Client({ name: 'smoke', version: '1' });
        try {
            git('init', '-b', 'main', '-q');
            writeFileSync(file, '// TODO P0 sensitive change @alice #api\n');
            git('add', '.');
            writeFileSync(file, '// FIXME P2 retry @陈 #web\n');
            const staged = cli('--staged', '--format', 'json');
            expect(staged.status, staged.stderr).toBe(1);
            const report = JSON.parse(staged.stdout);
            expect(report.findings[0].text).toContain('@alice');
            expect(cli('--staged', '--max', '1').status).toBe(0);
            expect(cli('--staged', '--max', '-1').status).toBe(2);
            expect(cli('--base', 'no-such-ref').status).toBe(2);
            const sarif = JSON.parse(cli('--staged', '--format', 'sarif').stdout);
            expect(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri).toBe(
                'feature%20test.ts'
            );
            git(
                '-c',
                'user.name=Fixture',
                '-c',
                'user.email=fixture@example.invalid',
                'commit',
                '-qm',
                'baseline',
                '--no-gpg-sign'
            );
            git('checkout', '-qb', 'feature');
            writeFileSync(file, '// TODO P1 branch change @alice #api\n');
            git('add', '.');
            git(
                '-c',
                'user.name=Fixture',
                '-c',
                'user.email=fixture@example.invalid',
                'commit',
                '-qm',
                'feature',
                '--no-gpg-sign'
            );
            expect(cli('--base', 'main').status).toBe(1);
            writeFileSync(file, '// TODO P0 sensitive change @alice #api\n');
            git('add', '.');
            writeFileSync(file, '// FIXME P2 retry @陈 #web\n');
            await client.connect(
                new StdioClientTransport({
                    command: process.execPath,
                    args: [path.resolve('dist/mcp/src/index.js'), root],
                    env: { TODO_TREE_LEGACY_ANNOTATIONS: '1', TODO_TREE_MARK_HOME: root + '-private' },
                    cwd: root,
                })
            );
            const invoke = async (name: string, args: Record<string, unknown> = {}) => {
                const response = await client.callTool({ name, arguments: args });
                const payload = (response.content as { text: string }[])[0].text;
                expect(response.isError, payload).not.toBe(true);
                return JSON.parse(payload);
            };
            const policy = await invoke('review_todo_changes', { scope: 'staged' });
            expect(policy.findings).toEqual(report.findings);
            expect(
                (await invoke('review_todo_changes', { scope: 'branch', baseBranch: 'main' })).findings[0].text
            ).toContain('branch change');
            const rows = await invoke('filter_todos', { query: 'owner:陈 label:web' });
            expect(rows).toHaveLength(1);
            expect(rows[0].scanner.tag).toBe('FIXME');
            const context = await invoke('get_agent_context');
            expect(context.summary.total).toBe(1);
            expect(context.items[0].ageDays).toBe(0);
            expect(context.items[0].gitStatus).toBe('staged+modified');
            const beyond = await invoke('get_agent_context', { offset: 1, limit: 1 });
            expect(beyond.summary.total).toBe(1);
            expect(beyond.items).toHaveLength(0);
            expect(await invoke('filter_todos', { query: '', offset: 1 })).toHaveLength(0);
            expect((await client.callTool({ name: 'scan_workspace', arguments: { root: '..' } })).isError).toBe(true);
            expect((await client.callTool({ name: 'scan_file', arguments: { file: '..' } })).isError).toBe(true);
            expect((await client.callTool({ name: 'get_agent_context', arguments: { limit: 0 } })).isError).toBe(true);
            const uri = 'todo-tree://agent-context/' + encodeURIComponent(root);
            const resource = async () => JSON.parse((await client.readResource({ uri })).contents[0].text as string);
            expect((await resource()).items[0].assignee).toBe('陈');
            const updates: string[] = [];
            client.setNotificationHandler(ResourceUpdatedNotificationSchema, (n) => {
                updates.push(n.params.uri);
            });
            await client.subscribeResource({ uri });
            await resource();
            writeFileSync(file, '// TODO P2 @second\n');
            await expect.poll(() => updates.includes(uri), { timeout: 4500 }).toBe(true);
            expect((await resource()).items[0].assignee).toBe('second');
            updates.length = 0;
            git('add', '.');
            await expect.poll(() => updates.includes(uri), { timeout: 5000 }).toBe(true);
            expect((await resource()).items[0].gitStatus).toBe('staged');
            git(
                '-c',
                'user.name=Test',
                '-c',
                'user.email=fixture@example.invalid',
                'commit',
                '-qm',
                'saved',
                '--no-gpg-sign'
            );
            await expect.poll(async () => (await resource()).items[0].gitStatus).toBeUndefined();
            mkdirSync(path.join(root, 'build'));
            updates.length = 0;
            writeFileSync(path.join(root, 'build', 'task.ts'), '// TODO P2 @build');
            await expect.poll(() => updates.includes(uri), { timeout: 5000 }).toBe(true);
            expect((await resource()).items.some((i: { assignee: string }) => i.assignee === 'build')).toBe(true);
            updates.length = 0;
            git('checkout', '-q', 'main');
            await expect.poll(() => updates.includes(uri), { timeout: 5000 }).toBe(true);
            const direct = await invoke('get_agent_context', {});
            expect((await resource()).items).toEqual(direct.items);
            expect(direct.items.some((i: { assignee: string }) => i.assignee === 'alice')).toBe(true);
            const annotations = 'todo-tree://annotations/' + encodeURIComponent(root);
            await client.subscribeResource({ uri: annotations });
            await client.unsubscribeResource({ uri });
            await invoke('annotate_finding', {
                annotations: [{ file: 'feature test.ts', line: 1, message: 'Review due date' }],
            });
            await expect.poll(() => updates.includes(annotations), { timeout: 4500 }).toBe(true);
            const saved = JSON.parse((await client.readResource({ uri: annotations })).contents[0].text as string);
            expect(saved.annotations[0].message).toBe('Review due date');
            const stored = path.join(root, '.todo-tree', 'annotations.json');
            const bytes = readFileSync(stored);
            for (const source of ['', '  ']) {
                const invalid = await client.callTool({ name: 'clear_annotations', arguments: { source } });
                expect(invalid.isError).toBe(true);
                expect(readFileSync(stored)).toEqual(bytes);
            }
            updates.length = 0;
            writeFileSync(stored, bytes);
            await expect.poll(() => updates.includes(annotations), { timeout: 5000 }).toBe(true);
            updates.length = 0;
            saved.annotations[0].message = 'Externally replaced';
            writeFileSync(stored + '.replacement', JSON.stringify(saved));
            renameSync(stored + '.replacement', stored);
            await expect.poll(() => updates.includes(annotations), { timeout: 5000 }).toBe(true);
            expect((await client.readResource({ uri: annotations })).contents[0].text).toContain('Externally replaced');
            updates.length = 0;
            rmSync(path.dirname(stored), { recursive: true });
            await expect.poll(() => updates.includes(annotations), { timeout: 5000 }).toBe(true);
            expect(
                JSON.parse((await client.readResource({ uri: annotations })).contents[0].text as string).annotations
            ).toEqual([]);
            updates.length = 0;
            mkdirSync(path.dirname(stored));
            writeFileSync(stored, bytes);
            await expect.poll(() => updates.includes(annotations), { timeout: 5000 }).toBe(true);
            expect((await client.readResource({ uri: annotations })).contents[0].text).toContain('Review due date');
            expect(updates).not.toContain(uri);
            updates.length = 0;
            expect(await invoke('clear_annotations')).toEqual({ cleared: 1 });
            await expect.poll(() => updates.includes(annotations), { timeout: 5000 }).toBe(true);
            expect(
                JSON.parse((await client.readResource({ uri: annotations })).contents[0].text as string).annotations
            ).toEqual([]);
            await client.unsubscribeResource({ uri: annotations });
        } finally {
            await client.close();
            rmSync(root, { recursive: true, force: true, maxRetries: 4 });
            rmSync(root + '-private', { recursive: true, force: true, maxRetries: 4 });
        }
    }, 45000);
});
