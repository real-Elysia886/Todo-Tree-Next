import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

it('T01 previews both clients and checks the default policy without creating any files or loading a scanner', () => {
    const base = mkdtempSync(join(tmpdir(), 'doctor-'));
    const project = join(base, 'project');
    mkdirSync(project);
    try {
        // Windows runners can supply an 8.3 TEMP alias. Both previews must report the canonical directory.
        const root = realpathSync.native(project);
        for (const cmd of ['init', 'doctor']) {
            const r = spawnSync(process.execPath, [resolve('dist/mcp/src/markCli.js'), cmd], {
                cwd: project,
                windowsHide: true,
                encoding: 'utf8',
                env: {
                    ...process.env,
                    TODO_TREE_MARK_HOME: join(base, 'missing'),
                    TODO_TREE_SCANNER_PATH: join(base, 'none'),
                    TODO_TREE_AGENT: 'Test launcher',
                    TODO_TREE_CONVERSATION_ID: 'private-conversation',
                },
            });
            expect(r.status, r.stderr).toBe(0);
            expect(r.stdout).not.toContain('private-conversation');
            expect(JSON.parse(r.stdout)).toMatchObject({
                root,
                policy: { mode: 'manual', source: 'launcher' },
                capabilities: { scanner: false, session: 'launcher', marks: true },
                store: 'absent',
            });
            if (cmd === 'init') {
                const { templates } = JSON.parse(r.stdout);
                expect(templates.stdio.args).toEqual([root]);
                expect(templates.claude.args).toEqual(['claude', '--root', root]);
            }
            expect(readdirSync(base)).toEqual(['project']);
            expect(readdirSync(root)).toEqual([]);
        }
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});
