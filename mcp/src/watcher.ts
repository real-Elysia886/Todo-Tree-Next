import * as chokidar from 'chokidar';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { loadConfig } from './config.js';
import * as scanner from './scanner.js';
import type { AgentContext } from './types.js';

export type ResourceKind = 'agent-context' | 'annotations';

export class FileWatcher {
    private watcher?: ReturnType<typeof chokidar.watch>;
    private pending = new Map<ResourceKind, ReturnType<typeof setTimeout>>();
    private context?: Promise<AgentContext>;
    private ready?: Promise<void>;
    private midnight?: ReturnType<typeof setTimeout>;
    private stopped = false;

    private rollover() {
        const day = 86400000;
        this.midnight = setTimeout(
            () => {
                if (this.stopped) return;
                this.context = undefined;
                this.notify('agent-context');
                this.rollover();
            },
            day - (Date.now() % day) + 1
        );
        this.midnight.unref();
    }

    constructor(
        private root: string,
        private notify: (kind: ResourceKind) => void,
        private debounceMs = 300
    ) {}

    start(): Promise<void> {
        if (this.ready) return this.ready;
        const relative = (file: string) => path.relative(this.root, file).split(path.sep);
        const targets = [this.root];
        try {
            // Worktrees keep their index and branch refs outside the project directory.
            const git = execFileSync(
                'git',
                [
                    'rev-parse',
                    '--path-format=absolute',
                    '--git-path',
                    'index',
                    '--git-path',
                    'HEAD',
                    '--git-path',
                    'refs',
                    '--git-path',
                    'packed-refs',
                ],
                {
                    cwd: this.root,
                    encoding: 'utf8',
                    timeout: 2500,
                    windowsHide: true,
                    stdio: ['ignore', 'pipe', 'ignore'],
                }
            );
            for (const file of git.trimEnd().split(/\r?\n/)) if (path.isAbsolute(file)) targets.push(file);
        } catch {
            /* Standalone folders have no Git metadata. */
        }
        const external = process.env.TODO_TREE_CONFIG ?? path.join(homedir(), '.config', 'todo-tree', 'config.json');
        targets.push(path.resolve(external));
        this.rollover();
        const watcher = (this.watcher = chokidar.watch(targets, {
            ignored: (file) => {
                const parts = relative(file);
                const git = parts.indexOf('.git');
                if (git >= 0 && parts.length > git + 1)
                    return !['index', 'HEAD', 'refs', 'packed-refs', 'logs'].includes(parts[git + 1]);
                return parts.includes('node_modules') || parts[0] === 'dist' || parts[0] === 'target';
            },
            ignoreInitial: true,
            followSymlinks: false,
        }));
        this.ready = new Promise((resolve, reject) => {
            watcher.once('ready', resolve);
            watcher.on('error', (error) => {
                this.context = undefined;
                reject(error);
            });
        });
        watcher.on('all', (event, file) => {
            const name = relative(file).join('/');
            // A new directory can already contain its first file before the OS
            // starts watching its children. Also handle whole-directory removal.
            if (name === '.todo-tree' && (event === 'addDir' || event === 'unlinkDir')) this.changed('annotations');
            this.changed(name === '.todo-tree/annotations.json' ? 'annotations' : 'agent-context');
        });
        return this.ready;
    }

    // Coalesce successful MCP writes with any corresponding filesystem events.
    changed(kind: ResourceKind) {
        if (this.stopped) return;
        if (kind === 'agent-context') this.context = undefined;
        clearTimeout(this.pending.get(kind));
        this.pending.set(
            kind,
            setTimeout(() => {
                this.pending.delete(kind);
                this.notify(kind);
            }, this.debounceMs)
        );
    }

    getCachedContext(): Promise<AgentContext> {
        if (this.context) return this.context;
        const promise = scanner.getAgentContext(this.root, loadConfig(this.root));
        this.context = promise;
        // Coalesce concurrent requests only. Git refs, external config and the UTC day
        // may change without a notification inside this directory.
        const release = () => {
            if (this.context === promise) this.context = undefined;
        };
        promise.then(release, release);
        return promise;
    }

    async stop() {
        if (this.stopped) return;
        this.stopped = true;
        clearTimeout(this.midnight);
        for (const timer of this.pending.values()) clearTimeout(timer);
        this.pending.clear();
        this.context = undefined;
        await this.watcher?.close();
    }
}
