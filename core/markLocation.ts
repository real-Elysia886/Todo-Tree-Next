import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import * as path from 'node:path';

export type Span = { file: string; line: number; column?: number; endLine?: number; endColumn?: number };
export type Anchor = Required<Span> & {
    fileHash: string;
    lineHash: string;
    firstLineLength?: number;
    before?: string;
    after?: string;
};
export type Location = {
    state: 'exact' | 'moved' | 'ambiguous' | 'changed' | 'unavailable';
    range?: Required<Span>;
    lines?: string[];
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
function readSource(root: string, file: string) {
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
    return { file: relativeFile(s.file), line, column, endLine, endColumn };
}

export function capture(root: string, s: Span) {
    const { hash, lines } = readSource(root, s.file);
    const range = position(lines, s);
    const start = range.line - 1;
    const excerpt = lines.slice(start, range.endLine);
    const text = excerpt.join('\n');
    if (!text.trim() || text.length > 8000) throw new Error('Select non-empty source up to 8000 characters.');
    const anchor: Anchor = {
        ...range,
        fileHash: hash,
        lineHash: digest(text),
        firstLineLength: excerpt[0].length,
        before: start ? digest(lines[start - 1]) : undefined,
        after: range.endLine < lines.length ? digest(lines[range.endLine]) : undefined,
    };
    return { anchor, excerpt };
}

function matchSource({ hash, lines }: ReturnType<typeof readSource>, a: Anchor, preview: boolean): Location {
    const size = a.endLine - a.line + 1;
    const at = (start: number): Location => ({
        state: start === a.line - 1 ? 'exact' : 'moved',
        range: position(lines, { ...a, line: start + 1, endLine: start + size }),
        ...(preview ? { lines: lines.slice(start, start + size) } : {}),
    });
    if (hash === a.fileHash) return at(a.line - 1);
    // Never pick the nearest occurrence of a repeated statement by distance alone.
    const candidates: number[] = [];
    const contextual: number[] = [];
    for (let i = 0; i <= lines.length - size; i++) {
        if (a.firstLineLength !== undefined && lines[i].length !== a.firstLineLength) continue;
        if (digest(lines.slice(i, i + size).join('\n')) !== a.lineHash) continue;
        candidates.push(i);
        if (
            (a.before || a.after) &&
            (!a.before || (i > 0 && digest(lines[i - 1]) === a.before)) &&
            (!a.after || (i + size < lines.length && digest(lines[i + size]) === a.after))
        )
            contextual.push(i);
    }
    if (candidates.length === 1) return at(candidates[0]);
    if (contextual.length === 1) return at(contextual[0]);
    return { state: candidates.length ? 'ambiguous' : 'changed' };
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
    return anchors.map((a) => (a.file === file ? matchSource(source, a, false) : { state: 'unavailable' }));
}

export function revision(root: string) {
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
