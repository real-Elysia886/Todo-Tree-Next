import type { TodoPriority } from './protocol';

/** Canonical query input for tree nodes, the workbench and MCP. */
export interface TodoLike {
    label?: string;
    after?: string;
    before?: string;
    fsPath?: string;
    actualTag?: string;
    tag?: string;
    subTag?: string;
    priority?: string;
    assignee?: string;
    dueDate?: string;
    labels?: readonly string[];
}

interface Query {
    terms: string[];
    fields: Record<string, string[]>;
}

const fieldNames = new Set(['tag', 'path', 'file', 'text', 'priority', 'status', 'owner', 'label', 'due', 'is']);

export function parse(text = ''): Query {
    const query: Query = { terms: [], fields: {} };
    // Keep unknown fields literal (e.g. URLs, Windows drives or constructor:foo).
    for (const token of tokenize(text)) {
        const colon = token.indexOf(':');
        const key = token.slice(0, colon).toLowerCase();
        if (colon > 0 && fieldNames.has(key.replace(/^-/, ''))) {
            const value = token.slice(colon + 1);
            if (value) (query.fields[key] ??= []).push(value);
        } else {
            query.terms.push(token);
        }
    }
    return query;
}

function tokenize(text: string, strict = false): string[] {
    const tokens: string[] = [];
    let current = '';
    let quote = '';
    for (const ch of text) {
        if (quote) {
            if (ch === quote) quote = '';
            else current += ch;
        } else if ((ch === '"' || ch === "'") && (!current || current.endsWith(':') || current === '-')) {
            quote = ch;
        } else if (/\s/.test(ch)) {
            if (current) tokens.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    if (quote && strict) throw new Error('Unclosed quotation in review query.');
    if (current) tokens.push(current);
    return tokens;
}

export function todayUtc(): string {
    return new Date().toISOString().slice(0, 10);
}

export function validDate(value?: string): value is string {
    if (!value || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

export function isDone(node: TodoLike): boolean {
    return (node.actualTag || node.tag)?.toLowerCase() === '[x]';
}

export function isOverdue(node: TodoLike, today: string): boolean {
    return !isDone(node) && validDate(node.dueDate) && node.dueDate < today;
}

export function isUrgent(node: TodoLike): boolean {
    return !isDone(node) && (node.priority === 'P0' || node.priority === 'P1');
}

export function priorityOf(text: string): TodoPriority {
    const upper = text.toUpperCase();
    const match = upper.match(/\bP[0-3]\b/);
    if (match) return match[0] as TodoPriority;
    return upper.includes('TODO!') ? 'P0' : upper.includes('TODO?') ? 'P2' : 'none';
}

/** Metadata for editor buffers, ripgrep matches and Git patches without a Rust payload. */
export function metadataOf(text: string) {
    const assignee = text.match(/(?:^|\s)@([\p{L}\p{N}_.-]+)/u)?.[1].replace(/\.+$/, '');
    const due = Array.from(text.matchAll(/(?:^|\s)due:(\d{4}-\d\d-\d\d)(?![\p{L}\p{N}_-])/giu), (m) => m[1]).find(
        validDate
    );
    const labels = Array.from(text.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu), (m) => m[1]);
    return { priority: priorityOf(text), assignee, dueDate: due, labels };
}

/** A misspelt policy must never be interpreted as a successful check. */
export function validatePolicy(text: string) {
    const enums: Record<string, string[]> = {
        is: ['active', 'done', 'urgent', 'overdue', 'unassigned'],
        status: ['done', 'open', 'unknown'],
        priority: ['p0', 'p1', 'p2', 'p3', 'none'],
        due: ['none', 'today', 'overdue', 'upcoming'],
    };
    for (const token of tokenize(text, true)) {
        const colon = token.indexOf(':');
        if (colon < 1) continue;
        const field = token.slice(0, colon).replace(/^-/, '').toLowerCase(),
            value = token.slice(colon + 1).toLowerCase();
        if (!fieldNames.has(field)) continue;
        if (
            !value ||
            (Object.hasOwn(enums, field) && !enums[field].includes(value) && !(field === 'due' && validDate(value)))
        )
            throw new Error('Invalid review filter: ' + token);
    }
}

function compile(query: Query, caseSensitive: boolean, today: string) {
    const norm = (s: string) => (caseSensitive ? s : s.toLowerCase());
    const predicates: Array<(node: TodoLike) => boolean> = [];
    const textOf = (n: TodoLike) => [n.label, n.after, n.before].filter(Boolean).join(' ');
    if (query.terms.length) {
        const terms = query.terms.map((t) => ({
            exclude: t.startsWith('-') && t.length > 1,
            value: norm(t.length > 1 ? t.replace(/^-/, '') : t),
        }));
        predicates.push((n) => {
            const haystack = norm(
                [
                    textOf(n),
                    n.fsPath,
                    n.actualTag,
                    n.tag,
                    n.subTag,
                    n.priority,
                    n.assignee,
                    n.dueDate,
                    ...(n.labels ?? []),
                ]
                    .filter(Boolean)
                    .join(' ')
            );
            return terms.every((t) => haystack.includes(t.value) !== t.exclude);
        });
    }

    for (const [field, args] of Object.entries(query.fields)) {
        const exclude = field.startsWith('-');
        const name = field.replace(/^-/, '');
        const values = args.map(norm);
        const contains = (s: string) => {
            const value = norm(s);
            return values.some((v) => value.includes(v));
        };
        const keywords = new Set(args.map((v) => v.toLowerCase()));
        const test = (n: TodoLike) => {
            const tag = n.actualTag || n.tag || '';
            switch (name) {
                case 'tag':
                    return contains(tag);
                case 'path':
                    return values.some((v) =>
                        norm(n.fsPath ?? '')
                            .replaceAll('\\', '/')
                            .includes(v.replaceAll('\\', '/'))
                    );
                case 'file':
                    return contains((n.fsPath || '').split(/[\\/]/).pop() || '');
                case 'text':
                    return contains(textOf(n));
                case 'priority':
                    return values.includes(norm(n.priority || 'none'));
                case 'status':
                    return keywords.has(isDone(n) ? 'done' : tag === '[ ]' ? 'open' : 'unknown');
                case 'owner':
                    return n.assignee
                        ? values.some((v) => v.replace(/^@/, '') === norm(n.assignee!))
                        : keywords.has('none');
                case 'label':
                    return n.labels?.some((label) => values.some((v) => v.replace(/^#/, '') === norm(label))) ?? false;
                case 'due': {
                    const due = n.dueDate;
                    if (!validDate(due)) return keywords.has('none');
                    return (
                        keywords.has(due) ||
                        (keywords.has('today') && due === today) ||
                        (keywords.has('overdue') && isOverdue(n, today)) ||
                        (keywords.has('upcoming') && !isDone(n) && due > today)
                    );
                }
                case 'is':
                    return (
                        (keywords.has('active') && !isDone(n)) ||
                        (keywords.has('done') && isDone(n)) ||
                        (keywords.has('urgent') && isUrgent(n)) ||
                        (keywords.has('overdue') && isOverdue(n, today)) ||
                        (keywords.has('unassigned') && !isDone(n) && !n.assignee)
                    );
                default:
                    return false;
            }
        };
        predicates.push((n) => test(n) !== exclude);
    }
    return (node: TodoLike) => predicates.every((predicate) => predicate(node));
}

export function createMatcher(text = '', caseSensitive = false, today = todayUtc()): (node: TodoLike) => boolean {
    return compile(parse(text), caseSensitive, today);
}

export function matchesNode(node: TodoLike, query: Query, caseSensitive: boolean): boolean {
    return compile(query, caseSensitive, todayUtc())(node);
}
