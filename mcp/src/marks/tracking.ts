import { execFileSync } from 'node:child_process';
import {
    digest,
    declarationHash,
    gitEntry,
    locate,
    matchSource,
    readSource,
    relativeFile,
    type Location,
    type Span,
} from '../../../core/markLocation.js';
import type { Mark } from './model.js';

type Candidate = { range: Required<Span>; sourceHash: string; basis: string[] };
export type Tracking = {
    state: 'reliable' | 'uncertain' | 'candidate';
    basis: string[];
    candidate?: Candidate;
    reason?: string;
};
function git(root: string, ...args: string[]) {
    return execFileSync('git', ['--literal-pathspecs', '--no-optional-locks', ...args], {
        cwd: root,
        windowsHide: true,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
        timeout: 2500,
        maxBuffer: 2097152,
        env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
    });
}
const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
function oldRevision(m: Mark) {
    return (m.anchorGit ?? m.git).commit;
}

// A surviving path can be an entirely new file. Do not trust an identical line across a recorded deletion.
export function currentLocation(root: string, m: Mark, preview = false, head?: string): Location {
    const here = locate(root, m.anchor, preview);
    return verifyPath(root, m, here, head);
}
function verifyPath(root: string, m: Mark, here: Location, head?: string, cache?: Map<string, boolean>): Location {
    const from = oldRevision(m);
    if (!here.range || !from || !gitEntry(root)) return here;
    try {
        if (!oid.test(from)) return { state: 'ambiguous' };
        const to = head ?? git(root, 'rev-parse', '--verify', 'HEAD').trim();
        if (to !== from) {
            const key = from + ':' + m.anchor.file;
            if (cache?.has(key)) return cache.get(key) ? here : { state: 'ambiguous' };
            git(root, 'merge-base', '--is-ancestor', from, to);
            const intact = !git(
                root,
                'log',
                '-1',
                '--format=%H',
                '--no-renames',
                '--diff-filter=D',
                from + '..' + to,
                '--',
                m.anchor.file
            ).trim();
            cache?.set(key, intact);
            if (!intact) return { state: 'ambiguous' };
        }
    } catch {
        return { state: 'ambiguous' };
    }
    return here;
}

// A page or report sees one saved version per file. Release the index between files.
export function locateMany(root: string, marks: Mark[], head?: string) {
    const byFile = new Map<string, Mark[]>(),
        out = new Map<string, Location>(),
        history = new Map<string, boolean>();
    for (const m of marks) {
        const group = byFile.get(m.anchor.file) ?? [];
        group.push(m);
        byFile.set(m.anchor.file, group);
    }
    for (const [file, group] of byFile) {
        let src;
        try {
            src = readSource(root, file);
        } catch {
            for (const m of group) out.set(m.id, { state: 'unavailable' });
            continue;
        }
        const index = new Map();
        for (const m of group) {
            try {
                out.set(m.id, verifyPath(root, m, matchSource(src, m.anchor, false, index), head, history));
            } catch {
                out.set(m.id, { state: 'unavailable' });
            }
        }
    }
    return out;
}

export function track(root: string, m: Mark, here: Location): Tracking {
    const a = m.anchor;
    const uncertain = (reason: string): Tracking => ({ state: 'uncertain', basis: [], reason });
    if (here.range)
        return {
            state: 'reliable',
            basis:
                here.sourceHash === a.fileHash
                    ? ['file', 'line']
                    : ['line', 'context', ...(a.symbolHash ? ['symbol'] : [])],
        };
    if (here.state === 'ambiguous') return uncertain(locate(root, a).range ? 'path-reused' : 'ambiguous');
    const from = oldRevision(m);
    if (!from || !oid.test(from) || !gitEntry(root)) return uncertain('no-history');
    try {
        git(root, 'merge-base', '--is-ancestor', from, 'HEAD');
        if (git(root, 'rev-parse', '--show-prefix').trim()) return uncertain('limited');
        const entry = git(root, 'ls-tree', '-z', from, '--', relativeFile(a.file));
        const blob = entry.match(/^100\d+ blob ([a-f0-9]+)\t/)?.[1];
        if (!blob) return uncertain('no-history');
        const original = git(root, 'cat-file', 'blob', blob)
            .replace(/^\uFEFF/, '')
            .replace(/\r\n?/g, '\n');
        if (digest(original) !== a.fileHash) return uncertain('no-history');
        const originalSymbol = declarationHash(original.split('\n'), a.line);
        const names = git(
            root,
            'diff',
            '--no-ext-diff',
            '--no-textconv',
            '--name-status',
            '-z',
            '-M',
            from,
            '--',
            '.'
        ).split('\0');
        let renamed: string | undefined;
        for (let i = 0; i < names.length && names[i]; ) {
            const kind = names[i++],
                old = names[i++];
            if (/^[RC]/.test(kind)) {
                const dest = names[i++];
                if (old === a.file && kind.startsWith('R')) renamed = dest;
            }
        }
        const paths = new Set(
            git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.')
                .split('\0')
                .filter(Boolean)
        );
        if (paths.size > 1000) return uncertain('limited');
        const retained = paths.has(a.file);
        if (
            retained &&
            git(
                root,
                'log',
                '-1',
                '--format=%H',
                '--no-renames',
                '--diff-filter=D',
                from + '..HEAD',
                '--',
                a.file
            ).trim()
        )
            return uncertain('path-reused');
        let budget = 16000000;
        let found: Candidate | undefined;
        for (const file of paths) {
            if (file === a.file) continue;
            let src;
            try {
                src = readSource(root, file);
            } catch {
                continue;
            }
            budget -= src.lines.reduce((n, s) => n + s.length + 1, 0);
            if (budget < 0) return uncertain('limited');
            if (src.hash === a.fileHash && a.repeated !== false) return uncertain('ambiguous');
            const loc = matchSource(src, { ...a, file }, false);
            if (loc.state === 'ambiguous') return uncertain('ambiguous');
            if (!loc.range) continue;
            if (found) return uncertain('ambiguous');
            const basis = ['line'];
            if (file === renamed) basis.push('git-rename');
            if (src.hash === a.fileHash) basis.push('blob');
            const { line, endLine } = loc.range;
            if (
                (line > 1 && digest(src.lines[line - 2]) === a.before) ||
                (src.lines[endLine] !== undefined && digest(src.lines[endLine]) === a.after)
            )
                basis.push('context');
            if (originalSymbol && declarationHash(src.lines, line) === originalSymbol) basis.push('symbol');
            found = { range: loc.range, sourceHash: src.hash, basis };
        }
        if (!found) return uncertain(here.state === 'unavailable' ? 'missing' : 'changed');
        if (retained && found.basis.includes('blob')) return uncertain('path-reused');
        if (
            !found.basis.includes('blob') &&
            !(found.basis.includes('context') && (found.basis.includes('symbol') || found.basis.includes('git-rename')))
        )
            return uncertain('ambiguous');
        return { state: 'candidate', candidate: found, basis: found.basis };
    } catch {
        return uncertain('no-history');
    }
}
