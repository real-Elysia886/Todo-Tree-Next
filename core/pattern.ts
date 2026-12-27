/** Keep the expression compatible with VS Code, ripgrep and Rust's regex crate.
 * Use horizontal whitespace so a blank line cannot consume the next task. */
export const defaultRegex = '(//|#|<!--|;|/\\*|^|^[ \\t]*([-*+]|\\d+[.)]))[ \\t]*($TAGS)';
export const markdownCheckbox = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(\[[ xX]\])/;

export function tagRegex(tags: readonly string[]): string {
    return (
        '(' +
        tags
            .slice()
            .sort()
            .reverse()
            .map((tag) => {
                if (tag.toLowerCase() === '[x]') return '\\[[xX]\\]';
                return tag.replace(/[|{}()[\]^$+*?.\\-]/g, '\\$&');
            })
            .join('|') +
        ')'
    );
}

export function expandTags(regex: string, tags: readonly string[]): string {
    const expanded = regex.split('($TAGS)').join(tagRegex(tags));
    // A configured TODO inside an unchecked list still counts if checkbox tags are disabled.
    if (regex !== defaultRegex || tags.includes('[ ]')) return expanded;
    const explicit = tags.filter((t) => t.toLowerCase() !== '[x]');
    return explicit.length
        ? '(?:' + expanded + ')|(?:^[ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+\\[ \\][ \\t]+' + tagRegex(explicit) + ')'
        : expanded;
}

/** Code after a block comment and adjacent tasks are not part of its metadata. */
export function taskText(text: string, start = 0, end = text.length) {
    const task = text.slice(start, end).trim();
    const closer = task.startsWith('/*') ? '*/' : task.startsWith('<!--') ? '-->' : undefined;
    const stop = closer ? task.indexOf(closer) : -1;
    return closer && stop >= 0 ? task.slice(0, stop + closer.length) : task;
}

export function nativeMarkdown(tags: readonly string[]) {
    return tags.includes('[ ]') && tags.some((tag) => tag.toLowerCase() === '[x]');
}
