import * as chokidar from 'chokidar';
import * as path from 'node:path';
import { loadConfig } from './config.js';
import * as scanner from './scanner.js';
import type { AgentContext } from './types.js';

export type ResourceKind = 'agent-context' | 'annotations';

export class FileWatcher {
    private watcher?: ReturnType<typeof chokidar.watch>;
    private pending = new Map<ResourceKind, ReturnType<typeof setTimeout>>();
    private context?: Promise<AgentContext>;
    private ready?: Promise<void>;
    private readonly ignored = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', 'target']);

    constructor(
        private root: string,
        private notify: (kind: ResourceKind) => void,
        private debounceMs = 300
    ) {}

    start(): Promise<void> {
        if (this.ready) return this.ready;
        const relative = (file: string) => path.relative(this.root, file).split(path.sep);
        const watcher = (this.watcher = chokidar.watch(this.root, {
            ignored: (file) => relative(file).some((segment) => this.ignored.has(segment)),
            ignoreInitial: true,
            followSymlinks: false,
            depth: 20,
        }));
        this.ready = new Promise((resolve, reject) => {
            watcher.once('ready', resolve);
            watcher.on('error', (error) => {
                this.context = undefined;
                reject(error);
            });
        });
        watcher.on('all', (_event, file) => {
            const parts = relative(file);
            const kind = parts.join('/') === '.todo-tree/annotations.json' ? 'annotations' : 'agent-context';
            if (kind === 'agent-context') this.context = undefined;
            clearTimeout(this.pending.get(kind));
            this.pending.set(
                kind,
                setTimeout(() => {
                    this.pending.delete(kind);
                    this.notify(kind);
                }, this.debounceMs)
            );
        });
        return this.ready;
    }

    getCachedContext(): Promise<AgentContext> {
        if (this.context) return this.context;
        const promise = scanner.getAgentContext(this.root, loadConfig(this.root));
        this.context = promise;
        // Do not let a rejected or late response overwrite a newer generation.
        promise.catch(() => {
            if (this.context === promise) this.context = undefined;
        });
        return promise;
    }

    async stop() {
        for (const timer of this.pending.values()) clearTimeout(timer);
        this.pending.clear();
        this.context = undefined;
        await this.watcher?.close();
    }
}
