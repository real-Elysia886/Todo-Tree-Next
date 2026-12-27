import { execGit } from '../core/review';
import * as fs from 'fs';
import * as path from 'path';

interface GitStatusEntry {
    indexStatus: string;
    worktreeStatus: string;
    file: string;
}

export function changedFiles(roots: string[]): Promise<string[]> {
    return collect(roots, 'changed');
}

export function stagedFiles(roots: string[]): Promise<string[]> {
    return collect(roots, 'staged');
}

function collect(roots: string[], mode: 'changed' | 'staged'): Promise<string[]> {
    return Promise.all(
        roots.map(async (root) => {
            const top = (await execGit(['rev-parse', '--show-toplevel'], root)).trimEnd();
            return status(root).then((entries) => {
                return entries
                    .filter((entry) => {
                        if (mode === 'staged') {
                            return entry.indexStatus && entry.indexStatus !== ' ' && entry.indexStatus !== '?';
                        }
                        return entry.indexStatus !== ' ' || entry.worktreeStatus !== ' ';
                    })
                    .map((entry) => path.resolve(top, entry.file))
                    .filter((file) => {
                        try {
                            return fs.existsSync(file) && fs.statSync(file).isFile();
                        } catch {
                            return false;
                        }
                    });
            });
        })
    ).then((groups) => {
        const seen = new Set<string>();
        return groups.flat().filter((file: string) => {
            if (seen.has(file)) {
                return false;
            }
            seen.add(file);
            return true;
        });
    });
}

async function status(root: string): Promise<GitStatusEntry[]> {
    return parseStatus(await execGit(['status', '--porcelain', '-z', '--untracked-files=all', '--', '.'], root));
}

export function parseStatus(stdout: string): GitStatusEntry[] {
    const parts = stdout.split('\0').filter((part) => part !== '');
    const entries: GitStatusEntry[] = [];

    for (let i = 0; i < parts.length; i++) {
        const item = parts[i];
        if (item.length < 4) {
            continue;
        }

        const indexStatus = item[0];
        const worktreeStatus = item[1];
        const file = item.substring(3);

        // In porcelain -z the destination comes first, followed by the old path.
        if ([indexStatus, worktreeStatus].some((status) => status === 'R' || status === 'C')) i++;

        entries.push({
            indexStatus,
            worktreeStatus,
            file,
        });
    }

    return entries;
}
