/** Search is deliberately permissive. Editing requires a recognizable comment or text task. */
export function editableTask(line: string, start: number, tag: string, language: string) {
    const prefix = line.slice(0, start).trim();
    const prose = /^(?:markdown|plaintext|mdx|restructuredtext|asciidoc)$/.test(language);
    if (prose && /^(?:[-*+]|\d+[.)])?$/.test(prefix)) return true;
    // A quoted marker or an expression such as TODO?.run() is never an edit target.
    if (/['"\x60]/.test(prefix)) return false;
    if (/^\[[ xX]\]$/.test(tag) && !/^(?:\s|$)/.test(line.slice(start + tag.length))) return false;
    if (/^(?:python|ruby|shellscript|powershell|yaml|toml|perl|r|dockerfile)$/.test(language))
        return /(?:^|\s)#$/.test(prefix);
    if (/^(?:sql|lua|haskell)$/.test(language)) return /(?:^|\s)--$/.test(prefix);
    if (/^(?:html|xml|vue|svelte)$/.test(language) && prefix.endsWith('<!--')) return true;
    return /(?:\/\/+|\/\*+)$/.test(prefix) && !/^(?:json|css|html|xml)$/.test(language);
}

/** Return only the token to change. Leave comment markers, names, labels and spacing untouched. */
export interface TaskChange {
    kind: 'complete' | 'reopen' | 'priority';
    start: number;
    end: number;
    replacement: string;
    priority?: string;
}

export function lineEdits(line: string, tagStart: number, tag: string): TaskChange[] {
    if (tagStart < 0 || !tag || line.slice(tagStart, tagStart + tag.length).toLowerCase() !== tag.toLowerCase())
        return [];
    if (/^\[[ xX]\]$/.test(tag)) {
        const done = tag.toLowerCase() === '[x]';
        return [
            {
                kind: done ? 'reopen' : 'complete',
                start: tagStart + 1,
                end: tagStart + 2,
                replacement: done ? ' ' : 'x',
            },
        ];
    }
    const end = tagStart + tag.length;
    const after = line.slice(end);
    // Never rewrite the middle of an identifier, a subtag or a priority mentioned in prose.
    if (!/^[!?:\s]|^$/.test(after)) return [];
    if (/^[!?]/.test(after) && tag.toUpperCase() !== 'TODO') return [];
    const token = /^([!?:]?\s*)(P[0-3])\b/i.exec(after);
    if (/\bP[0-3]\b/i.test(after.slice(token?.[0].length ?? 0))) return [];
    const marker = tag.toUpperCase() === 'TODO' && (after.startsWith('!') || after.startsWith('?'));
    const old = token?.[2].toUpperCase() ?? (marker ? (after[0] === '!' ? 'P0' : 'P2') : undefined);
    const start = end + (token ? token[1].length : after.startsWith(':') ? 1 : 0);
    const stop = token ? start + 2 : marker ? end + 1 : start;
    const space = stop < line.length && !/\s/.test(line[stop]) ? ' ' : '';
    return ['P0', 'P1', 'P2', 'P3']
        .filter((priority) => priority !== old)
        .map((priority) => ({
            kind: 'priority',
            start,
            end: stop,
            priority,
            replacement: token ? priority : ' ' + priority + space,
        }));
}
