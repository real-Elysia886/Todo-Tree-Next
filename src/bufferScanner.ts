import { markdownCheckbox } from '../core/pattern';
import type { Uri } from 'vscode';
import type { SearchResult } from './searchResults';

/** Both dirty editors and staged blobs have an in-memory source of truth. Columns are 1-based UTF-16. */
export function scanBuffer(
    uri: Uri,
    text: string,
    regex: RegExp,
    strip: (s: string) => string = (s) => s
): SearchResult[] {
    const results: SearchResult[] = [];
    let line = 1,
        start = 0;
    for (const hit of text.matchAll(regex)) {
        if (!hit[0]) continue;
        const leading = hit[0].match(/^[\r\n]+/)?.[0].length ?? 0;
        const offset = hit.index + leading;
        if (leading === hit[0].length) continue;
        // Advance a single cursor, even for dense files with thousands of matches.
        while (start < offset) {
            const end = text.indexOf('\n', start);
            if (end < 0 || end >= offset) break;
            start = end + 1;
            line++;
        }
        const end = text.indexOf('\n', offset);
        const previous = results.at(-1);
        if (previous?.line === line && !previous.extraLines && !markdownCheckbox.test(previous.match)) {
            previous.taskEnd = offset - start;
        }
        const result: SearchResult = {
            uri,
            line,
            column: offset - start + 1,
            match: text.slice(start, end < 0 ? text.length : end).replace(/\r$/, ''),
        };
        const extra = hit[0].slice(leading).split(/\r?\n/).slice(1);
        if (extra.length)
            result.extraLines = extra.map((s, i) => ({ uri, line: line + i + 1, column: 1, match: strip(s) }));
        if (result.column > 1 && markdownCheckbox.exec(result.match)?.[1].toLowerCase() === '[x]') continue;
        results.push(result);
    }
    return results;
}
