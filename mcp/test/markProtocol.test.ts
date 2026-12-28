import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { Marks } from '../src/marks/service.js';
import { serve } from '../src/marks/http.js';

describe('headless agent collaboration', () => {
    it('runs two independent clients, a workbench and a CLI without Rust or VS Code', async () => {
        const base = mkdtempSync(join(tmpdir(), 'mark clients ')),
            root = join(base, 'project');
        mkdirSync(root);
        writeFileSync(join(root, 'pay.ts'), 'pay(order);\n');
        const env = { TODO_TREE_MARK_HOME: join(base, 'private'), TODO_TREE_SCANNER_PATH: join(base, 'absent') };
        const old = process.env.TODO_TREE_MARK_HOME;
        process.env.TODO_TREE_MARK_HOME = env.TODO_TREE_MARK_HOME;
        const marks = new Marks(root),
            board = await serve(marks);
        const url = new URL(board.url);
        const api = async (method: string, input: object = {}, extra: Record<string, string> = {}) =>
            fetch(url.origin + '/api/' + method, {
                method: 'POST',
                headers: {
                    origin: url.origin,
                    'Content-Type': 'application/json',
                    'X-Todo-Session': url.hash.slice(1),
                    ...extra,
                },
                body: JSON.stringify(input),
            });
        const post = async (method: string, input: object = {}) => {
            const res = await api(method, input);
            const body = (await res.json()) as any;
            expect(res.ok, JSON.stringify(body)).toBe(true);
            return body;
        };
        const agent = new Client({ name: 'Test CLI', version: '1' });
        const reviewer = new Client({ name: 'Review', version: '2' }, { capabilities: { elicitation: { form: {} } } });
        const connect = (client: Client, extra: Record<string, string> = {}) =>
            client.connect(
                new StdioClientTransport({
                    command: process.execPath,
                    args: [resolve('dist/mcp/src/index.js'), root],
                    env: { ...env, ...extra },
                    cwd: root,
                })
            );
        const call = async (client: Client, name: string, args: Record<string, unknown> = {}, error = false) => {
            const result = await client.callTool({ name, arguments: args });
            const raw = (result.content as { text: string }[])[0].text;
            expect(!!result.isError, raw).toBe(error);
            if (error) return raw;
            expect(result.structuredContent).toEqual(JSON.parse(raw));
            return JSON.parse(raw);
        };
        const cli = (...args: string[]) =>
            spawnSync(process.execPath, [resolve('dist/mcp/src/markCli.js'), ...args], {
                cwd: root,
                encoding: 'utf8',
                windowsHide: true,
                env: { ...process.env, ...env },
            });
        const input = {
            kind: 'uncertain',
            file: 'pay.ts',
            line: 1,
            reason: 'Test retry',
            verification: 'Retry after timeout',
        };
        try {
            expect((await api('list', {}, { origin: 'https://outside.invalid' })).status).toBe(403);
            expect((await api('list', {}, { 'X-Todo-Session': 'invalid' })).status).toBe(403);
            expect((await fetch(url.origin + '/api/list')).status).toBe(403);
            for (const file of ['/', '/app.js', '/app.css']) {
                const res = await fetch(url.origin + file);
                expect(res.ok, file).toBe(true);
                expect(res.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
                expect(await res.text()).not.toContain(url.hash.slice(1));
            }
            let confirmed = false;
            reviewer.setRequestHandler(ElicitRequestSchema, async (req) => {
                expect(req.params.message).toContain('pay.ts');
                return { action: 'accept', content: { approve: confirmed } };
            });
            await Promise.all([
                connect(agent, { TODO_TREE_AGENT: 'Builder fixture', TODO_TREE_CONVERSATION_ID: 'private-chat-id' }),
                connect(reviewer),
            ]);
            expect((await agent.listTools()).tools).toHaveLength(15);
            expect((await agent.getPrompt({ name: 'review_changes' })).messages[0].content).toMatchObject({
                type: 'text',
            });
            const policy = await call(agent, 'get_mark_policy');
            expect(policy.mode).toBe('manual');
            expect(policy.interactiveApproval).toBe(false);
            expect(policy.capabilities).toMatchObject({ session: 'launcher', scanner: false, approval: 'workbench' });
            expect(await call(reviewer, 'get_mark_policy')).toMatchObject({
                source: 'client',
                automatic: [],
                capabilities: { session: 'process', approval: 'interactive' },
            });
            await call(
                agent,
                'annotate_finding',
                { annotations: [{ file: 'pay.ts', line: 1, message: 'bypass' }] },
                true
            );
            await call(agent, 'create_mark', { ...input, approved: true }, true);
            expect((await call(agent, 'create_mark', input)).status).toBe('approval_required');
            expect((await post('list')).pending).toEqual([]);
            const denied = await call(agent, 'create_mark', { ...input, requestApproval: true });
            expect((await post('list')).pending[0].message).toContain('Retry after timeout');
            await post('reject', { requestId: denied.requestId });
            expect((await api('approve', { requestId: denied.requestId })).status).toBe(400);
            const request = await call(agent, 'create_mark', { ...input, requestApproval: true });
            expect(request.status).toBe('approval_required');
            expect((await post('list')).total).toBe(0);
            expect(cli('approve', request.requestId).status).toBe(2);
            expect(cli('mode', 'strict').status).toBe(2);
            expect(
                cli(
                    'create',
                    '--file',
                    'pay.ts',
                    '--line',
                    '1',
                    '--kind',
                    'critical',
                    '--reason',
                    'review',
                    '--verification',
                    'test'
                ).status
            ).toBe(3);
            await post('approve', { requestId: request.requestId });
            const r = await call(agent, 'create_mark', input);
            expect(r.status).toBe('created');
            expect((await call(agent, 'create_mark', input)).status).toBe('approval_required');
            const { id, version } = r.mark;
            const detail = await post('detail', { id });
            expect(detail.origin.conversation.id).toBe('private-chat-id');
            expect(detail.history[0].via).toBe('grant');
            const update = { id, version, note: 'Reproduced', requestApproval: true };
            await call(reviewer, 'update_mark', update, true);
            confirmed = true;
            const note = await call(reviewer, 'update_mark', update);
            expect(note.mark.version).toBe(2);
            const history = (await call(agent, 'get_mark_context', { id })).history;
            expect(history[1].via).toBe('prompt');
            expect(history[1].actor.conversationSource).toBe('local');
            expect(JSON.stringify(history)).not.toContain('private-chat-id');
            const p = (await post('list')).policy;
            const strict = { ...p, workspace: { mode: 'strict' } };
            await post('policy', { expected: p, policy: strict });
            expect((await api('policy', { expected: p, policy: p })).status).toBe(400);
            const concurrent = { ...input, reason: 'Race across processes' };
            const both = await Promise.all([
                call(agent, 'create_mark', concurrent),
                call(reviewer, 'create_mark', concurrent),
            ]);
            expect(both.map((r) => r.status).sort()).toEqual(['created', 'duplicate']);
            const proposed = await call(reviewer, 'resolve_mark', { id, version: 2, note: 'Verified with replay' });
            expect(proposed.mark.status).toBe('review');
            const closed = await post('review', { id, version: 3, action: 'resolve', note: 'Confirmed by owner' });
            expect(closed.status).toBe('resolved');
            const show = cli('show', id);
            expect(show.status, show.stderr).toBe(0);
            expect(JSON.parse(show.stdout).status).toBe('resolved');
            expect(show.stdout).not.toContain('private-chat-id');
            const list = await call(reviewer, 'list_marks', { offset: 1, limit: 1 });
            expect(list.total).toBe(2);
            expect(list.items).toHaveLength(1);
            expect(cli('handoff', id).stdout).toContain('Confirmed by owner');
            expect(cli('handoff', id).stdout).toContain('Verified with replay');
            const manual = await post('create', { ...input, kind: 'user' });
            expect(manual.status).toBe('created');
            const owned = await post('detail', { id: manual.mark.id });
            expect(owned.history[0].via).toBe('reviewer');
            expect((await api('forget', { id: owned.id, version: 99 })).status).toBe(400);
            await post('forget', { id: owned.id, version: 1 });
            expect((await api('detail', { id: owned.id })).status).toBe(400);
            await post('policy', { expected: strict, policy: { ...p, workspace: { mode: 'off' } } });
            await call(reviewer, 'create_mark', { ...input, requestApproval: true }, true);
            expect((await api('create', { ...input, kind: 'user' })).status).toBe(400);
            expect(readdirSync(root)).toEqual(['pay.ts']);
        } finally {
            await Promise.allSettled([agent.close(), reviewer.close()]);
            board.close();
            marks.close();
            if (old === undefined) delete process.env.TODO_TREE_MARK_HOME;
            else process.env.TODO_TREE_MARK_HOME = old;
            rmSync(base, { force: true, recursive: true, maxRetries: 5 });
        }
    }, 45000);
});
