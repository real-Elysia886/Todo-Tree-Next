import { markdownCheckbox, tagRegex } from './pattern.js';
import { metadataOf } from './tasks.js';

export interface DebtItem {
    file: string;
    line: number;
    tag: string;
    text: string;
    status: 'added' | 'removed';
}

// A Git patch has no language service. Recognize a leading task, list item or
// comment, without treating a variable called TODO as an addition.
function taskPattern(tags: string[], caseSensitive: boolean) {
    const prefix = String.raw`(?:^(?:(?:[-*+]+|\d+[.)])\s+)?|//|#|<!--|;|/\*|--|^\*)[ \t]*`;
    return new RegExp(prefix + tagRegex(tags) + '(?=$|[^A-Za-z0-9_])', caseSensitive ? '' : 'i');
}

/** Retain the source for reports, but read priority and owner from the comment only. */
export function debtMetadata(item: DebtItem) {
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
        const text = line.slice(1).trim();
        const checkbox = markdownCheckbox.exec(text);
        if (checkbox) {
            const checkedTag = names.find((n) => n.toLowerCase() === checkbox[1].toLowerCase());
            if (!checkedTag) return;
            items.push({
                file: added ? to || from : from || to,
                line: number,
                tag: checkedTag,
                text,
                status: added ? 'added' : 'removed',
            });
            return;
        }
        const match = tagPattern.exec(text);
        if (!match) return;
        const tag = caseSensitive
            ? match[1]
            : (names.find((n) => n.toLowerCase() === match[1].toLowerCase()) ?? match[1]);
        items.push({
            file: added ? to || from : from || to,
            line: number,
            tag,
            text,
            status: added ? 'added' : 'removed',
        });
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
