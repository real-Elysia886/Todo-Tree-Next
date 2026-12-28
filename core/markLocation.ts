import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import * as path from 'node:path';

export type Span = { file: string; line: number; column?: number; endLine?: number; endColumn?: number };
export type Anchor = Required<Span> & {
    fileHash: string;
    lineHash: string;
    symbolHash?: string;
    firstLineLength?: number;
    repeated?: boolean;
    before?: string;
    after?: string;
};
export type Location = {
    state: 'exact' | 'moved' | 'ambiguous' | 'changed' | 'unavailable';
    range?: Required<Span>;
    lines?: string[];
    sourceHash?: string;
};

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function workspaceRoot(dir: string) {
    const root = realpathSync.native(dir);
    if (!statSync(root).isDirectory()) throw new Error('Expected a workspace directory.');
    return root;
}

export function relativeFile(file: string) {
    const unsafe = /[<>:"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
    const parts = file.replaceAll('\\', '/').split('/');
    if (
        file.length > 1024 ||
        unsafe.test(file) ||
        parts.some(
            (s) =>
                !s ||
                /[. ]$/.test(s) ||
                /^(?:\.git|\.todo-tree(?:-next)?|\.env(?:\..*)?|\.ssh|\.npmrc|\.netrc|id_rsa|id_ed25519|.*\.(?:pem|key|pfx)|con|prn|aux|nul|com\d|lpt\d)$/i.test(
                    s
                )
        )
    ) {
        throw new Error('Expected a relative project source path without traversal or sensitive files.');
    }
    return parts.join('/');
}

// Read a bounded regular file only. Never follow a link into another project or the private store.
export function readSource(root: string, file: string) {
    const full = path.resolve(workspaceRoot(root), relativeFile(file));
    if (realpathSync.native(full) !== full) throw new Error('Use the canonical source path without symlinks.');
    const max = 2 * 1024 * 1024;
    const stat = statSync(full);
    if (!stat.isFile() || stat.nlink > 1 || stat.size > max)
        throw new Error('Expected a regular, unlinked file up to 2 MiB.');
    const fd = openSync(full, 'r');
    try {
        const current = fstatSync(fd);
        if (current.dev !== stat.dev || current.ino !== stat.ino || !current.isFile() || current.size > max)
            throw new Error('File changed during read.');
        const buf = Buffer.alloc(current.size);
        let offset = 0;
        while (offset < buf.length) {
            const n = readSync(fd, buf, offset, buf.length - offset, null);
            if (n === 0) throw new Error('File changed during read.');
            offset += n;
        }
        if (buf.includes(0)) throw new Error('Expected UTF-8 source text.');
        const text = new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/\r\n?/g, '\n');
        const lines = text.split('\n', 100001);
        if (lines.length > 100000) throw new Error('Too many source lines.');
        return { hash: digest(text), lines };
    } finally {
        closeSync(fd);
    }
}

function position(lines: string[], s: Span): Required<Span> {
    const { line, column = 1, endLine = line } = s;
    const endColumn = s.endColumn ?? lines[endLine - 1]?.length + 1;
    if (
        ![line, endLine, column, endColumn].every((n) => Number.isSafeInteger(n) && n > 0) ||
        endLine < line ||
        endLine > lines.length ||
        endLine - line >= 20 ||
        column > lines[line - 1].length + 1 ||
        endColumn > lines[endLine - 1].length + 1 ||
        (line === endLine && column >= endColumn)
    )
        throw new Error(
            'Invalid source range. Use 1-based lines and UTF-16 columns, exclusive end column, at most 20 lines.'
        );
    for (const [text, offset] of [
        [lines[line - 1], column - 1],
        [lines[endLine - 1], endColumn - 1],
    ] as const) {
        if (/[\ud800-\udbff]/.test(text.charAt(offset - 1)) && /[\udc00-\udfff]/.test(text.charAt(offset)))
            throw new Error('Invalid UTF-16 boundary.');
    }
    return { file: relativeFile(s.file), line, column, endLine, endColumn };
}

export function selection(lines: string[], range: Required<Span>) {
    const out = lines.slice();
    out[out.length - 1] = out[out.length - 1].slice(0, range.endColumn - 1);
    out[0] = out[0].slice(range.column - 1);
    return out;
}

// Use a nearby declaration only as corroboration. A local variable name is not a function identity.
export function declarationHash(lines: string[], line: number) {
    for (let i = line - 1; i >= Math.max(0, line - 100); i--) {
        const name = lines[i].match(
            /^\s*(?:(?:export|async|public|private|static|default|pub)\s+)*(?:function|def|fn|func|class)\s+([\w$]+)/u
        )?.[1];
        if (name) return digest(name);
    }
}

export function capture(root: string, s: Span) {
    const { hash, lines } = readSource(root, s.file);
    const range = position(lines, s);
    const start = range.line - 1;
    const excerpt = lines.slice(start, range.endLine);
    const text = excerpt.join('\n');
    if (!text.trim() || text.length > 8000) throw new Error('Select non-empty source up to 8000 characters.');
    if (!selection(excerpt, range).join('\n').trim()) throw new Error('Select non-empty source.');
    const repeated = lines.some(
        (v, i) => i !== start && v === excerpt[0] && excerpt.every((s, n) => lines[i + n] === s)
    );
    const anchor: Anchor = {
        ...range,
        fileHash: hash,
        lineHash: digest(text),
        symbolHash: declarationHash(lines, range.line),
        firstLineLength: excerpt[0].length,
        repeated,
        before: start ? digest(lines[start - 1]) : undefined,
        after: range.endLine < lines.length ? digest(lines[range.endLine]) : undefined,
    };
    return { anchor, excerpt };
}

type Index = Map<number, Map<string, number[]>>;
export function matchSource(
    { hash, lines }: ReturnType<typeof readSource>,
    a: Anchor,
    preview: boolean,
    index?: Index
): Location {
    const size = a.endLine - a.line + 1;
    const at = (start: number): Location => ({
        state: start === a.line - 1 ? 'exact' : 'moved',
        range: position(lines, { ...a, line: start + 1, endLine: start + size }),
        sourceHash: hash,
        ...(preview ? { lines: lines.slice(start, start + size) } : {}),
    });
    if (hash === a.fileHash) {
        // A transferred file digest alone cannot establish the integrity of its selected range.
        if (digest(lines.slice(a.line - 1, a.endLine).join('\n')) !== a.lineHash) return { state: 'changed' };
        return at(a.line - 1);
    }
    // One pass per span length for all visible marks. Compare the original context when
    // resolving repeated statements, even if only one copy remains in the new file.
    let byDigest = index?.get(size);
    if (!byDigest) {
        byDigest = new Map();
        for (let i = 0; i <= lines.length - size; i++) {
            if (!index && a.firstLineLength !== undefined && lines[i].length !== a.firstLineLength) continue;
            const hash = digest(size === 1 ? lines[i] : lines.slice(i, i + size).join('\n'));
            if (!index && hash !== a.lineHash) continue;
            const previous = byDigest.get(hash);
            if (previous) previous.push(i);
            else byDigest.set(hash, [i]);
        }
        index?.set(size, byDigest);
    }
    const candidates = byDigest.get(a.lineHash) ?? [];
    if (!candidates.length) return { state: 'changed' };
    // Old stores do not say whether the original selection appeared more than once.
    // A single surviving copy is not proof of identity after an edit.
    if (a.repeated !== false || candidates.length !== 1) return { state: 'ambiguous' };
    const start = candidates[0];
    if (a.symbolHash && declarationHash(lines, start + 1) !== a.symbolHash) return { state: 'ambiguous' };
    // If an enclosing declaration changed, a trailing brace alone could match
    // an unrelated function. Ask the reviewer when the nearby context is lost.
    const before = start > 0 ? lines[start - 1] : undefined;
    const after = lines[start + size];
    const sameBefore = before !== undefined && digest(before) === a.before;
    const sameAfter = after !== undefined && digest(after) === a.after;
    if (a.before && a.after && !sameBefore && (!sameAfter || !after?.replace(/[\s)}\];,]/gu, '')))
        return { state: 'ambiguous' };
    return at(start);
}

export function locate(root: string, a: Anchor, preview = false): Location {
    try {
        return matchSource(readSource(root, a.file), a, preview);
    } catch {
        return { state: 'unavailable' };
    }
}

// Compare only saved, visible files and read each once regardless of the number of marks.
export function locateVisible(root: string, file: string, anchors: Anchor[], document: string): Location[] {
    if (!anchors.length) return [];
    const source = readSource(root, file);
    if (source.hash !== digest(document.replace(/\r\n?/g, '\n'))) return [];
    const index: Index = new Map();
    return anchors.map((a) => (a.file === file ? matchSource(source, a, false, index) : { state: 'unavailable' }));
}

// Use the same repository boundary for project ownership and revision metadata.
// Worktrees and submodules can have a .git file instead of a directory.
export function gitEntry(root: string) {
    let dir = root;
    for (;;) {
        const entry = path.join(dir, '.git');
        const info = lstatSync(entry, { throwIfNoEntry: false });
        if (info?.isSymbolicLink()) throw new Error('Expected an unlinked Git directory or worktree file.');
        if (info) return entry;
        if (dir === path.dirname(dir)) return undefined;
        dir = path.dirname(dir);
    }
}

export function revision(root: string) {
    // A plain folder needs no Git processes while its mark transaction is open.
    if (!gitEntry(root)) return {};
    const git = (...args: string[]) => {
        try {
            return (
                execFileSync('git', ['--no-optional-locks', ...args], {
                    cwd: root,
                    windowsHide: true,
                    timeout: 1800,
                    encoding: 'utf8',
                    stdio: ['ignore', 'pipe', 'ignore'],
                    maxBuffer: 4096,
                }).trim() || undefined
            );
        } catch {
            return undefined;
        }
    };
    return { branch: git('symbolic-ref', '--quiet', '--short', 'HEAD'), commit: git('rev-parse', '--verify', 'HEAD') };
}
