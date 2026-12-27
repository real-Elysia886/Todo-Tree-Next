import { markdownCheckbox, tagRegex, taskText } from './pattern.js';
import { metadataOf } from './tasks.js';

export interface DebtItem {
    file: string;
    line: number;
    column?: number;
    endColumn?: number;
    task?: string;
    tag: string;
    text: string;
    status: 'added' | 'removed';
}

// A Git patch has no language service. Recognize a leading task, list item or
// comment, without treating a variable called TODO as an addition.
function taskPattern(tags: string[], caseSensitive: boolean) {
    const prefix = String.raw`(?:^(?:(?:[-*+]+|\d+[.)])\s+)?|//|#|<!--|;|/\*|--|^\*)[ \t]*`;
    return new RegExp(prefix + tagRegex(tags) + '(?=$|[^A-Za-z0-9_])', caseSensitive ? 'g' : 'gi');
}

/** Retain the source for reports, but read priority and owner from the comment only. */
export function debtMetadata(item: DebtItem) {
    if (item.task) return metadataOf(item.task);
    const match = item.tag && taskPattern([item.tag], false).exec(item.text);
    return metadataOf(match ? item.text.slice(match.index + match[0].length - match[1].length) : item.text);
}

export interface DebtReport {
    baseBranch: string;
    currentBranch: string;
    generatedAt: string;
    added: DebtItem[];
    removed: DebtItem[];
    summary: { added: number; removed: number; net: number };
}

// Git quotes control characters and, by default, non-ASCII bytes as C octal escapes.
function patchPath(header: string): string {
    let path = header.split('\t')[0];
    if (path === '/dev/null') return '';
    if (path.startsWith('"') && path.endsWith('"')) {
        const escapes: Record<string, string> = { a: '\x07', b: '\b', t: '\t', n: '\n', v: '\v', f: '\f', r: '\r' };
        path = path.slice(1, -1).replace(/(?:\\[0-7]{3})+|\\(.)/g, (part, ch: string | undefined) => {
            if (ch !== undefined) return escapes[ch] ?? ch;
            const bytes = part
                .split('\\')
                .slice(1)
                .map((code: string) => parseInt(code, 8));
            return new TextDecoder('utf-8', { ignoreBOM: true }).decode(Uint8Array.from(bytes));
        });
    }
    return path.replace(/^[ab]\//, '');
}

export function diffReader(tags: string[], caseSensitive: boolean) {
    const names = [...new Set(tags.filter(Boolean))].sort((a, b) => b.length - a.length);
    const tagPattern = taskPattern(names, caseSensitive);
    const items: DebtItem[] = [];
    let from = '',
        to = '',
        oldLine = 0,
        newLine = 0,
        inHunk = false;
    function read(line: string) {
        if (!names.length) return;
        if (line.startsWith('diff --git ')) {
            from = to = '';
            inHunk = false;
            return;
        }
        if (!inHunk && line.startsWith('--- ')) {
            from = patchPath(line.slice(4));
            return;
        }
        if (!inHunk && line.startsWith('+++ ')) {
            to = patchPath(line.slice(4));
            return;
        }
        const header = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
        if (header) {
            oldLine = Number(header[1]);
            newLine = Number(header[2]);
            inHunk = true;
            return;
        }
        if (!inHunk) return;
        if (line[0] === ' ') {
            oldLine++;
            newLine++;
            return;
        }
        if (line[0] !== '+' && line[0] !== '-') return;
        const added = line[0] === '+';
        const number = added ? newLine++ : oldLine++;
        const raw = line.slice(1).replace(/\r$/, ''),
            text = raw.trim();
        const add = (tag: string, start: number, end = raw.length) => {
            const task = taskText(raw, start, end);
            items.push({
                file: added ? to || from : from || to,
                line: number,
                tag,
                text,
                task,
                column: start + 1,
                endColumn: start + raw.slice(start, end).search(/\S/) + task.length + 1,
                status: added ? 'added' : 'removed',
            });
        };
        const checkbox = markdownCheckbox.exec(raw);
        const canonical = (s: string) => names.find((n) => n.toLowerCase() === s.toLowerCase()) ?? s;
        if (checkbox) {
            const checkedTag = names.find((n) => n.toLowerCase() === checkbox[1].toLowerCase());
            if (checkedTag) return add(checkedTag, 0);
            if (checkbox[1].toLowerCase() === '[x]') return;
            const description = raw.slice(checkbox[0].length).trimStart();
            const hit = tagPattern.exec(description);
            tagPattern.lastIndex = 0;
            if (hit)
                add(
                    canonical(hit[1]),
                    hit.index === 0 && hit[0].startsWith(hit[1]) ? 0 : raw.length - description.length + hit.index
                );
            return;
        }
        const matches = [...raw.trimStart().matchAll(tagPattern)];
        const indent = raw.length - raw.trimStart().length;
        matches.forEach((hit, i) =>
            add(canonical(hit[1]), indent + hit.index, matches[i + 1] ? indent + matches[i + 1].index : raw.length)
        );
    }
    return { read, items };
}

export function parseDiffForTodos(diff: string, tags: string[], caseSensitive = true): DebtItem[] {
    const reader = diffReader(tags, caseSensitive);
    for (const line of diff.split(/\r?\n/)) reader.read(line);
    return reader.items;
}

export function markdownText(value: string): string {
    return value.replace(/[\r\n\t]/g, ' ').replace(/[\\\x60*_[\]<>|~#!]/g, '\\$&');
}
