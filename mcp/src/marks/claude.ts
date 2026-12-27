import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { workspaceRoot } from '../../../core/markLocation.js';
import { idSchema } from './model.js';
import { instructions } from './protocol.js';

// One native Claude process and one private stdio server per conversation.
// No shell command, project configuration, chat export or persistent hook is needed.
export function claudeArgs(root: string, extra: string[], resume?: string) {
    const id = resume === undefined ? randomUUID() : idSchema.parse(resume);
    if (
        extra.some((a) =>
            /^(?:--(?:session-id|resume|continue|fork-session|mcp-config|worktree|remote|agent-teams)|-[rcw])(?:=|$)/.test(
                a
            )
        )
    )
        throw new Error(
            'Use todo-tree-marks claude --resume UUID for an existing session. Connection and workspace options are managed by the launcher.'
        );
    const env: Record<string, string> = { TODO_TREE_AGENT: 'Claude Code', TODO_TREE_CONVERSATION_ID: id };
    // Claude Code treats MCP `env` as an explicit environment rather than merging
    // the launcher's process environment. Preserve local storage and scanner
    // overrides so the managed server uses the same workspace configuration.
    for (const name of ['TODO_TREE_MARK_HOME', 'TODO_TREE_SCANNER_PATH']) {
        const value = process.env[name];
        if (value) env[name] = value;
    }
    const server = {
        type: 'stdio',
        command: process.execPath,
        args: [fileURLToPath(new URL('../index.js', import.meta.url)), root],
        env,
    };
    const config = JSON.stringify({ mcpServers: { 'todo-tree': server } });
    return [
        resume === undefined ? '--session-id' : '--resume',
        id,
        '--mcp-config',
        config,
        '--strict-mcp-config',
        '--append-system-prompt',
        'For Todo Tree review marks: ' + instructions,
        ...extra,
    ];
}

function executable() {
    const custom = process.env.TODO_TREE_CLAUDE_PATH;
    if (custom) {
        if (!isAbsolute(custom)) throw new Error('Use an absolute path to Claude Code.');
        return custom;
    }
    // Resolve before changing into the target repository. Do not run a local .cmd file.
    for (const dir of process.env.PATH?.split(delimiter) ?? []) {
        if (!isAbsolute(dir)) continue;
        const candidate = join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude');
        if (existsSync(candidate)) return candidate;
    }
    throw new Error('Install Claude Code on PATH or set TODO_TREE_CLAUDE_PATH to its native executable.');
}

export async function launchClaude(dir: string, extra: string[], resume?: string) {
    const root = workspaceRoot(dir);
    const args = claudeArgs(root, extra, resume);
    const env = { ...process.env };
    for (const name of [
        'TODO_TREE_CONVERSATION_TITLE',
        'TODO_TREE_CONVERSATION_URL',
        'TODO_TREE_MODEL',
        'TODO_TREE_LEGACY_ANNOTATIONS',
    ])
        delete env[name];
    const child = spawn(executable(), args, { cwd: root, env, stdio: 'inherit', shell: false });
    const leaveChildInControl = () => {};
    process.on('SIGINT', leaveChildInControl);
    try {
        return await new Promise<number>((resolve, reject) => {
            child.once('error', reject);
            child.once('exit', (code, signal) => resolve(code ?? (signal === 'SIGINT' ? 130 : 1)));
        });
    } finally {
        process.off('SIGINT', leaveChildInControl);
    }
}
