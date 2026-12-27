import { describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { claudeArgs } from '../src/marks/claude.js';

describe('Claude Code launcher', () => {
    it('forwards private mark storage and scanner overrides to the MCP process', () => {
        vi.stubEnv('TODO_TREE_MARK_HOME', resolve('private-mark-data'));
        vi.stubEnv('TODO_TREE_SCANNER_PATH', resolve('todo-scanner'));
        try {
            const args = claudeArgs(resolve('workspace'), ['-p', 'review']);
            const config = JSON.parse(args[args.indexOf('--mcp-config') + 1]);
            expect(args).toContain('--strict-mcp-config');
            expect(config.mcpServers['todo-tree'].env).toMatchObject({
                TODO_TREE_AGENT: 'Claude Code',
                TODO_TREE_MARK_HOME: resolve('private-mark-data'),
                TODO_TREE_SCANNER_PATH: resolve('todo-scanner'),
            });
        } finally {
            vi.unstubAllEnvs();
        }
    });
});
