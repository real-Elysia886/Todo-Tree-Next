#!/usr/bin/env node

import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { SubscribeRequestSchema, UnsubscribeRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import * as path from 'path';
import { realpathSync } from 'node:fs';
import { loadConfig } from './config.js';
import * as scanner from './scanner.js';
import { createMatcher } from './filterQuery.js';
import { loadAnnotations, addAnnotations, clearAnnotations } from './annotations.js';
import { evaluate } from '../../core/policy.js';
import { stagedReport, generateReport, formatMarkdown, formatJson, getDefaultBaseBranch } from './debtReport.js';
import { createBranchTodoRisk, getChangedFilesSinceBase } from './branchRisk.js';
import { FileWatcher } from './watcher.js';
import { instructions, registerMarks } from './marks/protocol.js';

const server = new McpServer(
    {
        name: 'todo-tree-mcp',
        version: '0.3.0',
    },
    { capabilities: { resources: { subscribe: true } }, instructions }
);

interface Subscription {
    watcher: FileWatcher;
    uris: Map<string, string>;
}
const watchers = new Map<string, Subscription>();

function resourceKey(uri: string) {
    const match = /^todo-tree:\/\/(agent-context|annotations)\/(.+)$/.exec(uri);
    if (!match) throw new Error('Unknown Todo Tree resource');
    return { kind: match[1], root: resolveRoot(decodeURIComponent(match[2])) };
}

// Use the startup directory as the common boundary for tools, writes and subscriptions.
const workspace = realpathSync(process.argv[2] || process.cwd());
const reviewMarks = registerMarks(server, workspace);
function resolveRoot(root?: string): string {
    const resolved = root ? realpathSync(path.resolve(workspace, root)) : workspace;
    const relative = path.relative(workspace, resolved);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
        throw new Error('Root must be inside the configured workspace');
    return resolved;
}

function resolveFile(root: string, filename: string): string {
    const candidate = path.resolve(root, filename);
    const relative = path.relative(root, candidate);
    if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
        throw new Error('File must be inside the configured workspace');
    const resolved = realpathSync(candidate);
    const actualRelative = path.relative(root, resolved);
    if (actualRelative === '..' || actualRelative.startsWith('..' + path.sep) || path.isAbsolute(actualRelative))
        throw new Error('File must be inside the configured workspace');
    return resolved;
}

const pageOptions = {
    limit: z.number().int().min(1).max(500).optional().describe('Maximum items to return. Omit for all.'),
    offset: z.number().int().nonnegative().safe().optional().describe('Number of matches to skip, starting at zero.'),
};
function page<T>(items: T[], { limit, offset = 0 }: { limit?: number; offset?: number }) {
    return items.slice(offset, limit ? offset + limit : undefined);
}

function getConfig(root: string) {
    return loadConfig(root);
}

// A plain read is stateless. Bind OS watchers to active subscriptions only.
server.server.setRequestHandler(SubscribeRequestSchema, async ({ params: { uri } }) => {
    const { root, kind } = resourceKey(uri);
    let subscription = watchers.get(root);
    if (!subscription) {
        const uris = new Map<string, string>();
        const watcher = new FileWatcher(root, (changed) => {
            for (const [address, type] of uris)
                if (type === changed) void server.server.sendResourceUpdated({ uri: address }).catch(() => {});
        });
        subscription = { watcher, uris };
        watchers.set(root, subscription);
    }
    subscription.uris.set(uri, kind);
    try {
        await subscription.watcher.start();
    } catch (error) {
        if (watchers.get(root) === subscription) watchers.delete(root);
        await subscription.watcher.stop();
        throw error;
    }
    return {};
});

server.server.setRequestHandler(UnsubscribeRequestSchema, async ({ params: { uri } }) => {
    const { root } = resourceKey(uri);
    const subscription = watchers.get(root);
    if (subscription?.uris.delete(uri) && !subscription.uris.size) {
        watchers.delete(root);
        await subscription.watcher.stop();
    }
    return {};
});

// Tool: scan_workspace
server.tool(
    'scan_workspace',
    'Scan a workspace directory for TODO/FIXME/BUG comments. Returns all matched items with file, line, tag, priority, and metadata.',
    {
        ...pageOptions,
        root: z.string().optional().describe('Absolute path to workspace root. Defaults to the server workspace.'),
        tags: z
            .array(z.string().min(1))
            .nonempty()
            .optional()
            .describe('Tags to scan for. Defaults to [TODO, FIXME, BUG, HACK, XXX, [ ], [x]].'),
        includeGlobs: z.array(z.string()).optional().describe('Glob patterns to include.'),
        excludeGlobs: z.array(z.string()).optional().describe('Glob patterns to exclude.'),
        caseSensitive: z.boolean().optional().describe('Case-sensitive matching. Default true.'),
        maxFileSize: z.number().int().positive().optional().describe('Max file size in bytes. Default 1048576.'),
    },
    async (params) => {
        const root = resolveRoot(params.root);
        const config = getConfig(root);
        if (params.tags) config.tags = params.tags;
        if (params.includeGlobs) config.includeGlobs = params.includeGlobs;
        if (params.excludeGlobs) config.excludeGlobs = params.excludeGlobs;
        if (params.caseSensitive !== undefined) config.caseSensitive = params.caseSensitive;
        if (params.maxFileSize) config.maxFileSize = params.maxFileSize;

        const result = page(await scanner.scanWorkspace(root, config), params);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
);

// Tool: scan_file
server.tool(
    'scan_file',
    'Scan a single file for TODO/FIXME comments.',
    {
        root: z.string().optional().describe('Workspace root path.'),
        file: z.string().describe('Absolute or relative path to the file.'),
        tags: z.array(z.string().min(1)).nonempty().optional(),
        caseSensitive: z.boolean().optional(),
    },
    async (params) => {
        const root = resolveRoot(params.root);
        const config = getConfig(root);
        if (params.tags) config.tags = params.tags;
        if (params.caseSensitive !== undefined) config.caseSensitive = params.caseSensitive;

        const filePath = resolveFile(root, params.file);
        const result = await scanner.scanFile(root, filePath, config);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
);

// Tool: get_agent_context
server.tool(
    'get_agent_context',
    'Get ranked TODO context for AI agents. Returns TODOs sorted by urgency with git status, age analysis, priority, and recommended actions. Use this for code review, task planning, or technical debt analysis.',
    {
        ...pageOptions,
        root: z.string().optional().describe('Workspace root. Defaults to the server workspace.'),
        tags: z.array(z.string().min(1)).nonempty().optional(),
        excludeGlobs: z.array(z.string()).optional(),
    },
    async (params) => {
        const root = resolveRoot(params.root);
        const config = getConfig(root);
        if (params.tags) config.tags = params.tags;
        if (params.excludeGlobs) config.excludeGlobs = params.excludeGlobs;

        const result = await scanner.getAgentContext(root, config);
        result.items = page(result.items, params);
        return { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] };
    }
);

// Tool: filter_todos
server.tool(
    'filter_todos',
    'Filter TODOs using structured queries like "tag:TODO path:src priority:P0". Supports field:value pairs and free-text search.',
    {
        ...pageOptions,
        root: z.string().optional().describe('Workspace root. Defaults to the server workspace.'),
        query: z
            .string()
            .describe(
                'Filter query. Fields: tag, path, file, text, priority, status, owner, label, due, is. Try is:overdue -owner:alice or is:active label:api.'
            ),
        tags: z.array(z.string().min(1)).nonempty().optional(),
        caseSensitive: z.boolean().optional(),
    },
    async (params) => {
        const root = resolveRoot(params.root);
        const config = getConfig(root);
        if (params.tags) config.tags = params.tags;
        const caseSensitive = params.caseSensitive ?? false;
        if (params.caseSensitive !== undefined) config.caseSensitive = params.caseSensitive;

        const matches = await scanner.scanWorkspace(root, config);
        const matcher = createMatcher(params.query, caseSensitive);
        const filtered = matches.filter((m) =>
            matcher({
                fsPath: m.fsPath,
                actualTag: m.scanner.tag,
                ...m.scanner,
                label: m.match,
            })
        );
        return { content: [{ type: 'text', text: JSON.stringify(page(filtered, params), null, 2) }] };
    }
);

// Tool: annotate_finding
server.tool(
    'annotate_finding',
    'Legacy annotations only with explicit launcher opt-in. Prefer create_mark for review work.',
    {
        root: z.string().optional().describe('Workspace root.'),
        annotations: z
            .array(
                z.object({
                    file: z.string(),
                    line: z.number().int().positive(),
                    column: z.number().int().positive().optional(),
                    message: z.string(),
                    severity: z.enum(['error', 'warning', 'information', 'hint']).optional(),
                    source: z.string().optional(),
                    code: z.string().optional(),
                })
            )
            .describe('Array of annotations to store.'),
    },
    async (params) => {
        const root = resolveRoot(params.root);
        reviewMarks.checkLegacy();
        const stored = addAnnotations(root, params.annotations);
        return { content: [{ type: 'text', text: JSON.stringify({ stored }) }] };
    }
);

// Tool: clear_annotations
server.tool(
    'clear_annotations',
    'Clear all agent annotations, optionally filtered by source.',
    {
        root: z.string().optional().describe('Workspace root.'),
        source: z.string().optional().describe('Only clear annotations from this source. Omit to clear all.'),
    },
    async (params) => {
        const root = resolveRoot(params.root);
        reviewMarks.checkLegacy();
        const cleared = clearAnnotations(root, params.source);
        return { content: [{ type: 'text', text: JSON.stringify({ cleared }) }] };
    }
);

// Tool: get_debt_report
server.tool(
    'get_debt_report',
    'Generate a TODO debt report comparing the current branch to a base branch. Shows added and removed TODOs in the diff.',
    {
        root: z.string().optional().describe('Workspace root.'),
        baseBranch: z.string().optional().describe('Base branch to compare against. Auto-detected if omitted.'),
        tags: z.array(z.string().min(1)).nonempty().optional().describe('Tags to look for in the diff.'),
        format: z.enum(['json', 'markdown']).optional().describe('Output format. Default json.'),
    },
    async (params) => {
        const root = resolveRoot(params.root);
        const config = getConfig(root);
        const tags = params.tags || config.tags;
        const baseBranch = params.baseBranch || (await getDefaultBaseBranch(root));
        const report = await generateReport(root, baseBranch, tags, config.caseSensitive);
        const content = params.format === 'markdown' ? formatMarkdown(report) : formatJson(report);
        return { content: [{ type: 'text', text: content }] };
    }
);

server.tool(
    'review_todo_changes',
    'Check newly added, unfinished tasks in the staged Git index or on this branch against a query. Does not read unstaged worktree changes.',
    {
        root: z.string().optional(),
        scope: z.enum(['staged', 'branch']),
        baseBranch: z.string().optional(),
        query: z
            .string()
            .optional()
            .describe('Defaults to is:urgent is:overdue. Empty matches all unfinished additions.'),
        max: z.number().int().nonnegative().optional(),
    },
    async ({ root: inputRoot, scope, baseBranch, query, max }) => {
        const root = resolveRoot(inputRoot);
        const { tags, caseSensitive } = getConfig(root);
        const report =
            scope === 'staged'
                ? await stagedReport(root, tags, caseSensitive)
                : await generateReport(root, baseBranch ?? (await getDefaultBaseBranch(root)), tags, caseSensitive);
        return { content: [{ type: 'text', text: JSON.stringify(evaluate(report, query, max), null, 2) }] };
    }
);

// Tool: get_branch_todo_risk
server.tool(
    'get_branch_todo_risk',
    'Assess TODO risk for the current branch compared to a base branch. Returns added/removed TODO debt, high-risk TODOs, overdue TODOs, TODOs in changed files, and a PR-ready Markdown checklist.',
    {
        root: z.string().optional().describe('Workspace root.'),
        baseBranch: z.string().optional().describe('Base branch to compare against. Auto-detected if omitted.'),
        tags: z.array(z.string().min(1)).nonempty().optional().describe('Tags to include in branch diff analysis.'),
        excludeGlobs: z.array(z.string()).optional().describe('Additional scanner exclude globs.'),
        markdownOnly: z.boolean().optional().describe('Return only the Markdown checklist. Default false.'),
    },
    async (params) => {
        const root = resolveRoot(params.root);
        const config = getConfig(root);
        if (params.tags) config.tags = params.tags;
        if (params.excludeGlobs) config.excludeGlobs = params.excludeGlobs;

        const baseBranch = params.baseBranch || (await getDefaultBaseBranch(root));
        const [debtReport, agentContext, changedFiles] = await Promise.all([
            generateReport(root, baseBranch, config.tags, config.caseSensitive),
            scanner.getAgentContext(root, config),
            getChangedFilesSinceBase(root, baseBranch),
        ]);
        const risk = createBranchTodoRisk(debtReport, agentContext, changedFiles);
        const text = params.markdownOnly ? risk.markdown : JSON.stringify(risk, null, 2);
        return { content: [{ type: 'text', text }] };
    }
);

// Resource: agent context (live, updates on file changes)
server.resource(
    'agent-context',
    new ResourceTemplate('todo-tree://agent-context/{root}', { list: () => ({ resources: [] }) }),
    async (uri) => {
        const { root } = resourceKey(uri.href);
        const context = await (watchers.get(root)?.watcher.getCachedContext() ??
            scanner.getAgentContext(root, getConfig(root)));
        return {
            contents: [
                {
                    uri: uri.href,
                    text: JSON.stringify(context, null, 2),
                    mimeType: 'application/json',
                },
            ],
        };
    }
);

// Resource: annotations
server.resource(
    'annotations',
    new ResourceTemplate('todo-tree://annotations/{root}', { list: () => ({ resources: [] }) }),
    async (uri) => {
        const { root } = resourceKey(uri.href);
        const annotations = loadAnnotations(root);
        return {
            contents: [
                {
                    uri: uri.href,
                    text: JSON.stringify(annotations, null, 2),
                    mimeType: 'application/json',
                },
            ],
        };
    }
);

async function main() {
    async function shutdown() {
        const active = Array.from(watchers.values());
        watchers.clear();
        scanner.kill();
        reviewMarks.close();
        await Promise.allSettled(active.map((s) => s.watcher.stop()));
    }

    process.once('SIGINT', () => void server.close());
    process.once('SIGTERM', () => void server.close());
    server.server.onclose = () => void shutdown();
    const transport = new StdioServerTransport();
    await server.connect(transport);
}

main().catch((err) => {
    process.stderr.write('Fatal error: ' + err.message + '\n');
    process.exit(1);
});
