import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { digest, type Anchor } from './markLocation.js';

export const kinds = ['uncertain', 'critical', 'unverified', 'workaround', 'assumption', 'user'] as const;
export const statuses = ['open', 'accepted', 'review', 'resolved', 'dismissed'] as const;
export type Kind = (typeof kinds)[number];
export type Status = (typeof statuses)[number];
export type MarkSummary = {
    id: string;
    kind: Kind;
    reason: string;
    verification: string;
    anchor: Anchor;
    status: Status;
    version: number;
};

export function dataFile(root: string) {
    root = realpathSync.native(root);
    const base = process.env.TODO_TREE_MARK_HOME || path.join(homedir(), '.todo-tree-next', 'marks');
    if (!path.isAbsolute(base)) throw new Error('TODO_TREE_MARK_HOME must be absolute.');
    const inside = (dir: string) => {
        const diff = path.relative(root, dir);
        return diff !== '..' && !diff.startsWith('..' + path.sep) && !path.isAbsolute(diff);
    };
    let parent = base;
    while (!existsSync(parent)) {
        const next = path.dirname(parent);
        if (next === parent) throw new Error('Missing data directory volume.');
        parent = next;
    }
    const directory = path.resolve(realpathSync.native(parent), path.relative(parent, base));
    if (inside(directory) || inside(base))
        throw new Error('Choose a private TODO_TREE_MARK_HOME outside the workspace.');
    const key = process.platform === 'win32' ? root.toLowerCase() : root;
    const file = path.join(directory, digest(key) + '.sqlite');
    for (const p of [base, file, file + '-wal', file + '-shm', file + '-journal']) {
        const st = lstatSync(p, { throwIfNoEntry: false });
        if (st?.isSymbolicLink() || (p !== base && st && (!st.isFile() || st.nlink > 1)))
            throw new Error('Unsafe mark store path.');
    }
    return file;
}

export function connect(file: string, readOnly: boolean): DatabaseSync {
    const sqlite = process.getBuiltinModule?.('node:sqlite') as typeof import('node:sqlite') | undefined;
    if (!sqlite) throw new Error('Agent marks require Node.js 22.17+ with node:sqlite.');
    const db = new sqlite.DatabaseSync(file, { readOnly });
    db.exec('PRAGMA busy_timeout=' + (readOnly ? 75 : 5000) + '; PRAGMA trusted_schema=OFF;');
    return db;
}

// VS Code only needs the visible review queue. Do not pass session IDs or history into editor diagnostics.
export function readQueue(root: string, relativePath?: string): MarkSummary[] {
    const file = dataFile(root);
    if (!existsSync(file)) return [];
    const db = connect(file, true);
    try {
        const rows = db
            .prepare(
                "SELECT json_remove(data,'$.history','$.origin','$.snapshot') AS data FROM marks WHERE status IN ('open','accepted','review')" +
                    (relativePath ? " AND json_extract(data,'$.anchor.file')=?" : '') +
                    ' ORDER BY updated DESC LIMIT 500'
            )
            .all(...(relativePath ? [relativePath] : []));
        return rows.map((row) => {
            const { id, kind, reason, verification, anchor, status, version } = JSON.parse(
                String(row.data)
            ) as MarkSummary;
            return { id, kind, reason, verification, anchor, status, version };
        });
    } finally {
        db.close();
    }
}
