import { createHash } from 'node:crypto';
import * as child_process from 'node:child_process';
import { diffReader, DebtReport, markdownText } from './diff.js';
export * from './diff.js';

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_BUFFER = 10 * 1024 * 1024;

function gitTimeoutMs(): number {
    const raw = process.env.TODO_TREE_GIT_TIMEOUT_MS;
    const parsed = raw ? parseInt(raw, 10) : NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_TIMEOUT_MS;
}

export function execGit(args: string[], cwd: string): Promise<string> {
    return new Promise((resolve, reject) => {
        child_process.execFile(
            'git',
            args,
            { cwd, windowsHide: true, maxBuffer: DEFAULT_MAX_BUFFER, timeout: gitTimeoutMs() },
            (err, stdout, stderr) => {
                if (err) {
                    const message = stderr ? `${err.message}: ${stderr}` : err.message;
                    reject(new Error(`git ${args.join(' ')} failed: ${message}`));
                    return;
                }
                resolve(stdout);
            }
        );
    });
}

export async function getDefaultBaseBranch(root: string): Promise<string> {
    for (const candidate of ['main', 'master', 'develop', 'origin/main', 'origin/master']) {
        try {
            await execGit(['rev-parse', '--verify', '--end-of-options', candidate + '^{commit}'], root);
            return candidate;
        } catch {
            // Remote-only clones might not have a local default branch.
        }
    }
    return 'main';
}

export async function mergeBase(root: string, baseBranch: string, head = 'HEAD'): Promise<string> {
    if (!baseBranch || baseBranch.startsWith('-') || /[\0\r\n]/.test(baseBranch))
        throw new Error('Invalid Git revision');
    const revision = (
        await execGit(['rev-parse', '--verify', '--end-of-options', baseBranch + '^{commit}'], root)
    ).trim();
    return (await execGit(['merge-base', revision, head], root)).trim();
}

export async function getChangedFilesSinceBase(root: string, baseBranch: string): Promise<string[]> {
    const base = await mergeBase(root, baseBranch);
    const output = await execGit(
        ['diff', '--relative', '--no-ext-diff', '--name-only', '-z', base, 'HEAD', '--', '.'],
        root
    );
    return output.split('\0').filter(Boolean);
}

// A generated file can easily push a real patch past execFile's stdout limit.
// Keep only matched tasks, Git diagnostics and the current incomplete line.
function streamDiff(args: string[], cwd: string, read: (line: string) => void): Promise<void> {
    return new Promise((resolve, reject) => {
        const git = child_process.spawn('git', args, {
            cwd,
            windowsHide: true,
            timeout: gitTimeoutMs(),
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        let diagnostics = '';
        let pending: string[] = [];
        const fail = (error: Error) => {
            git.kill();
            reject(error);
        };
        git.once('error', reject);
        git.stdout.once('error', fail);
        git.stderr.once('error', fail);
        git.stderr.setEncoding('utf8').on('data', (chunk: string) => {
            if (diagnostics.length < 4096) diagnostics += chunk.slice(0, 4096 - diagnostics.length);
        });
        git.stdout.setEncoding('utf8').on('data', (chunk: string) => {
            try {
                let start = 0;
                for (let end = chunk.indexOf('\n'); end >= 0; end = chunk.indexOf('\n', start)) {
                    const line = chunk.slice(start, end);
                    read(pending.length ? pending.join('') + line : line);
                    if (pending.length) pending = [];
                    start = end + 1;
                }
                if (start < chunk.length) pending.push(chunk.slice(start));
            } catch (error) {
                fail(error as Error);
            }
        });
        git.once('close', (code, signal) => {
            if (code !== 0 || git.killed) {
                reject(new Error('git diff failed (' + (signal ?? code) + '): ' + diagnostics.trim()));
                return;
            }
            try {
                if (pending.length) read(pending.join(''));
                resolve();
            } catch (error) {
                reject(error);
            }
        });
    });
}

/** Detect concurrent git add/reset without writing a tree object or loading a large index into JS. */
export async function stagedIdentity(root: string) {
    const hash = createHash('sha256');
    await streamDiff(
        [
            'diff',
            '--cached',
            '--no-ext-diff',
            '--no-textconv',
            '--no-renames',
            '--relative',
            '--raw',
            '--no-abbrev',
            '--',
            '.',
        ],
        root,
        (line) => {
            if (/^:[0-7]{6} [0-7]{6} [a-f0-9]+ [a-f0-9]+ U\t/.test(line))
                throw new Error('Resolve unmerged files before review.');
            hash.update(line).update('\n');
        }
    );
    return hash.digest('hex');
}

async function report(
    root: string,
    base: string | undefined,
    tags: string[],
    caseSensitive: boolean,
    head = 'HEAD'
): Promise<DebtReport> {
    const args = base === undefined ? ['--cached'] : [await mergeBase(root, base, head), head];
    const reader = diffReader(tags, caseSensitive);
    await streamDiff(
        [
            'diff',
            '--no-color',
            '--no-ext-diff',
            '--no-textconv',
            '--relative',
            '--src-prefix=a/',
            '--dst-prefix=b/',
            '--unified=0',
            ...args,
            '--',
            '.',
        ],
        root,
        reader.read
    );
    const currentBranch =
        base === undefined ? 'index' : (await execGit(['rev-parse', '--abbrev-ref', 'HEAD'], root)).trim();
    const { items } = reader;
    const added = items.filter((i) => i.status === 'added');
    const removed = items.filter((i) => i.status === 'removed');
    return {
        baseBranch: base ?? 'HEAD',
        currentBranch,
        generatedAt: new Date().toISOString(),
        added,
        removed,
        summary: { added: added.length, removed: removed.length, net: added.length - removed.length },
    };
}

export function generateReport(root: string, baseBranch: string, tags: string[], caseSensitive = true, head = 'HEAD') {
    return report(root, baseBranch, tags, caseSensitive, head);
}

export function stagedReport(root: string, tags: string[], caseSensitive = true) {
    return report(root, undefined, tags, caseSensitive);
}

export function formatMarkdown(report: DebtReport): string {
    const { summary } = report;
    const lines = [
        '# TODO Debt Report',
        '',
        markdownText(report.currentBranch) + ' vs ' + markdownText(report.baseBranch),
        '',
        report.generatedAt,
        '',
        '| Added | Removed | Net change |',
        '| ---: | ---: | ---: |',
        '| ' + summary.added + ' | ' + summary.removed + ' | ' + summary.net + ' |',
        '',
    ];
    for (const [title, items] of [
        ['Added', report.added],
        ['Removed', report.removed],
    ] as const) {
        if (items.length) {
            lines.push('## ' + title + ' TODOs', '');
            for (const item of items)
                lines.push(
                    '- **' +
                        markdownText(item.tag) +
                        '** ' +
                        markdownText(item.file) +
                        ':' +
                        item.line +
                        ' — ' +
                        markdownText(item.task ?? item.text)
                );
            lines.push('');
        }
    }
    return lines.join('\n');
}

export function formatJson(report: DebtReport): string {
    return JSON.stringify(report, null, 2);
}
