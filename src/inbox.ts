import { taskText } from '../core/pattern';
import { markdownText } from '../core/diff';
import { createMatcher, isDone, isOverdue, isUrgent, metadataOf, todayUtc, TodoLike } from '../core/tasks';
import type { SearchResult, Scope } from './searchResults';

export type Order = 'priority' | 'file' | 'due';
export interface View {
    query: string;
    page: number;
    order: Order;
}
export interface TrendPoint {
    date: string;
    count: number;
}
export interface Entry extends TodoLike {
    source: SearchResult;
    file: string;
    tag: string;
    label: string;
}
export const PAGE_SIZE = 40;

export function entryFor(source: SearchResult, file: string, extract: (text: string) => string): Entry {
    const text = source.scanner?.task ?? taskText(source.match, source.column - 1, source.taskEnd);
    const tag = source.scanner?.tag || (source.parsedTag ?? extract(text));
    const metadata = source.scanner ?? metadataOf(text);
    return {
        source,
        file,
        tag,
        fsPath: file,
        label: text.trim(),
        priority: metadata.priority,
        assignee: metadata.assignee,
        dueDate: metadata.dueDate,
        labels: metadata.labels,
    };
}

export function copyChecklist(entries: readonly Entry[]) {
    return entries
        .map((entry) => {
            const box = isDone(entry) ? '[x]' : '[ ]';
            const text = entry.label.replace(/^(?:(?:[-*+]|\d+[.)])\s+)?\[[ xX]\]\s*/, '');
            return '- ' + box + ' ' + markdownText(text) + ' — ' + markdownText(entry.file) + ':' + entry.source.line;
        })
        .join('\n');
}

function compareLocation(a: Entry, b: Entry) {
    return a.file.localeCompare(b.file) || a.source.line - b.source.line || a.source.column - b.source.column;
}

function rank(a: Entry, b: Entry, order: Order, today: string) {
    if (order === 'file') return compareLocation(a, b);
    const byDate = (a.dueDate || '9999').localeCompare(b.dueDate || '9999');
    return (
        Number(isDone(a)) - Number(isDone(b)) ||
        (order === 'due' ? byDate : 0) ||
        Number(isOverdue(b, today)) - Number(isOverdue(a, today)) ||
        (a.priority === b.priority ? 0 : (a.priority || 'none') < (b.priority || 'none') ? -1 : 1) ||
        byDate ||
        compareLocation(a, b)
    );
}

export function summarize(entries: Entry[], today = todayUtc()) {
    const tags = new Map<string, number>();
    const files = new Set<string>();
    let urgent = 0,
        overdue = 0,
        unassigned = 0,
        done = 0;
    for (const item of entries) {
        tags.set(item.tag, (tags.get(item.tag) ?? 0) + 1);
        files.add(item.fsPath ?? item.file);
        if (isDone(item)) {
            done++;
            continue;
        }
        if (isUrgent(item)) urgent++;
        if (isOverdue(item, today)) overdue++;
        if (!item.assignee) unassigned++;
    }
    return {
        total: entries.length,
        files: files.size,
        urgent,
        overdue,
        unassigned,
        done,
        tags: [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
    };
}

/** Sort once per index and order. Only the current slice crosses the webview boundary. */
export class Inbox {
    readonly stats: ReturnType<typeof summarize>;
    private order?: Order;
    private sorted: Entry[] = [];
    constructor(
        private readonly entries: Entry[],
        readonly today = todayUtc()
    ) {
        this.stats = summarize(entries, today);
    }
    select(view: View, caseSensitive = false) {
        if (this.order !== view.order) {
            this.sorted = this.entries.slice().sort((a, b) => rank(a, b, view.order, this.today));
            this.order = view.order;
        }
        const matches = view.query
            ? this.sorted.filter(createMatcher(view.query, caseSensitive, this.today))
            : this.sorted;
        const page = Math.max(0, Math.min(view.page, Math.ceil(matches.length / PAGE_SIZE) - 1));
        const visible = matches.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
        const rows = visible.map((item, id) => {
            const offset = item.label.toLowerCase().indexOf(item.tag.toLowerCase());
            const title =
                offset >= 0
                    ? item.label
                          .slice(offset + item.tag.length)
                          .replace(/^[!?:\s-]*(?:P[0-3]\b[:\s-]*)?/i, '')
                          .trim()
                    : item.label;
            return {
                id,
                file: item.file,
                line: item.source.line,
                column: item.source.column,
                labels: item.labels?.slice(0, 5).map((label) => label.slice(0, 50)),
                tag: item.tag,
                title: (title || item.label).slice(0, 500),
                priority: item.priority,
                owner: item.assignee,
                due: item.dueDate,
                done: isDone(item),
                overdue: isOverdue(item, this.today),
            };
        });
        return { matches, visible, page, rows };
    }
}

export interface Snapshot extends View {
    revision: number;
    scope: Scope;
    busy: boolean;
    elapsedMs?: number;
    stats: ReturnType<typeof summarize>;
    rows: ReturnType<Inbox['select']>['rows'];
    count: number;
    pageSize: number;
    workspace: string;
    engine: string;
    mode: string;
    maxFileSize: number;
    trend: TrendPoint[];
    pins: string[];
    treeFilter: string;
}

export function readView(input: unknown): View | undefined {
    if (!input || typeof input !== 'object') return;
    const { query, page, order } = input as Partial<View>;
    if (
        typeof query !== 'string' ||
        query.length > 500 ||
        typeof page !== 'number' ||
        !Number.isSafeInteger(page) ||
        page < 0 ||
        (order !== 'priority' && order !== 'file' && order !== 'due')
    )
        return;
    return { query, page, order };
}
