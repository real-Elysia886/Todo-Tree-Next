import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { TrendPoint } from './inbox';

const git = promisify(execFile);
export function parseGitLog(stdout: string) {
    return stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
            const [hash, date] = line.split(' ');
            return { hash, date: date?.substring(0, 10) ?? '' };
        });
}

export function countGitGrepOutput(stdout: string): number {
    return stdout.split('\n').reduce((total, line) => total + Number(line.match(/:(\d+)\s*$/)?.[1] ?? 0), 0);
}

export function buildGitGrepPattern(tags: string[]) {
    return tags.map((t) => t.replace(/[|{}()[\]^$+*?.\\-]/g, '\\$&')).join('|');
}

/** Serial and cancellable so opening the panel never starts ten parallel Git processes. */
export async function collectTrend(root: string, tags: string[], signal: AbortSignal): Promise<TrendPoint[]> {
    if (!tags.length) return [];
    const options = { cwd: root, signal, windowsHide: true, timeout: 8000, maxBuffer: 5 * 1024 * 1024 };
    const log = await git('git', ['log', '--format=%H %aI', '-n', '10', '--', '.'], options);
    const result: TrendPoint[] = [];
    const pattern = buildGitGrepPattern(tags);
    for (const commit of parseGitLog(log.stdout).reverse()) {
        if (signal.aborted) break;
        try {
            const { stdout } = await git(
                'git',
                ['grep', '-I', '-c', '-E', '-e', pattern, commit.hash, '--', '.'],
                options
            );
            result.push({ date: commit.date, count: countGitGrepOutput(stdout) });
        } catch (error) {
            if ((error as { code?: number }).code !== 1) throw error;
            result.push({ date: commit.date, count: 0 });
        }
    }
    return result;
}
