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
    return regex.split('($TAGS)').join(tagRegex(tags));
}

export function nativeMarkdown(tags: readonly string[]) {
    return tags.includes('[ ]') && tags.some((tag) => tag.toLowerCase() === '[x]');
}
