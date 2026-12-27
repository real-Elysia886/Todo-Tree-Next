import { markdownCheckbox } from '../core/pattern';
import type { Uri } from 'vscode';
import type { ScannerMatch } from './types';

export interface SearchResult {
    uri: Uri;
    match: string;
    parsedTag?: string;
    taskEnd?: number;
    line: number;
    column: number;
    scanner?: ScannerMatch['scanner'];
    staged?: { uri: Uri; root: string; ref: import('./gitIndex').BlobRef };
    extraLines?: SearchResult[];
}

/** Own a complete snapshot. Keys compare URI values, not object identity. */
export class ResultIndex {
    private readonly files = new Map<string, Map<string, SearchResult>>();
    private pending = new Set<string>();

    add(match: SearchResult) {
        const key = match.uri.toString();
        let positions = this.files.get(key);
        if (!positions) {
            positions = new Map();
            this.files.set(key, positions);
        }
        // ripgrep and JS can also find a TODO inside a checkbox description.
        if (match.column > 1 && positions.has(match.line + ':1') && markdownCheckbox.test(match.match)) return;
        positions.set(match.line + ':' + match.column, match);
        this.pending.add(key);
    }

    replace(uri: Uri, matches: SearchResult[]) {
        this.files.delete(uri.toString());
        this.pending.delete(uri.toString());
        for (const match of matches) this.add(match);
    }

    has(uri: Uri) {
        return this.files.has(uri.toString());
    }

    *values(): IterableIterator<SearchResult> {
        for (const bucket of this.files.values()) yield* bucket.values();
    }

    addToTree(tree: { add(match: SearchResult): void }) {
        for (const key of this.pending) {
            const bucket = this.files.get(key);
            if (bucket) for (const match of bucket.values()) tree.add(match);
        }
        this.pending.clear();
    }

    markAsNotAdded() {
        this.pending = new Set(this.files.keys());
    }

    containsMarkdown() {
        for (const bucket of this.files.values()) {
            if (bucket.values().next().value?.uri.fsPath.toLowerCase().endsWith('.md')) return true;
        }
        return false;
    }
}

export type Scope = 'workspace' | 'changed' | 'staged';

/** Only the most recent full scan may publish. A failed or cancelled job leaves the old index intact. */
export class ScanSession {
    private generation = 0;
    private timers = new Map<string, ReturnType<typeof setTimeout>>();
    index = new ResultIndex();
    scope: Scope = 'workspace';
    busy = false;
    elapsedMs?: number;

    start(scope: Scope) {
        this.cancel();
        const id = this.generation;
        const started = Date.now();
        const current = () => this.generation === id;
        this.busy = true;
        return {
            current,
            commit: (index: ResultIndex) => {
                if (!current()) return false;
                this.generation++;
                this.index = index;
                this.scope = scope;
                this.busy = false;
                this.elapsedMs = Date.now() - started;
                return true;
            },
        };
    }

    schedule(key: string, run: () => void, delay = 250) {
        this.forget(key);
        this.timers.set(
            key,
            setTimeout(() => {
                this.timers.delete(key);
                run();
            }, delay)
        );
    }

    forget(key: string) {
        clearTimeout(this.timers.get(key));
        this.timers.delete(key);
    }

    cancel() {
        this.generation++;
        this.busy = false;
        for (const timer of this.timers.values()) clearTimeout(timer);
        this.timers.clear();
    }
}
