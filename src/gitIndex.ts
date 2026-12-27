import { execFile } from 'node:child_process';
import { execGit } from '../core/review';

export interface BlobRef {
    file: string;
    oid: string;
    size: number;
}

const batchSize = 4 * 1024 * 1024;

function catFile(root: string, mode: '--batch-check' | '--batch', oids: string[], maxBuffer: number): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const proc = execFile(
            'git',
            ['cat-file', mode],
            { cwd: root, timeout: 15000, windowsHide: true, encoding: 'buffer', maxBuffer },
            (error, data) => (error ? reject(error) : resolve(data))
        );
        proc.stdin!.on('error', reject);
        proc.stdin!.end(oids.join('\n') + '\n');
    });
}

// Use object IDs from one index snapshot. Paths can contain whitespace, quotes and newlines.
export async function stagedBlobs(
    root: string,
    maxFileSize: number,
    include: (file: string) => boolean
): Promise<BlobRef[]> {
    const raw = await execGit(
        [
            'diff',
            '--cached',
            '--raw',
            '-z',
            '--relative',
            '--no-abbrev',
            '--no-ext-diff',
            '--no-renames',
            '--diff-filter=AMT',
            '--',
            '.',
        ],
        root
    );
    const tokens = raw.split('\0');
    const refs: BlobRef[] = [];
    for (let i = 0; i < tokens.length - 1; i += 2) {
        const [, mode, , oid] = tokens[i].split(' ');
        const file = tokens[i + 1];
        if (!file || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid)) throw new Error('Unexpected Git index record');
        if (mode.startsWith('100') && include(file)) refs.push({ file, oid, size: 0 });
    }
    if (!refs.length) return [];
    const lines = (
        await catFile(
            root,
            '--batch-check',
            refs.map((item) => item.oid),
            refs.length * 128
        )
    )
        .toString('ascii')
        .split('\n');
    return refs.filter((item, i) => {
        const [oid, type, size] = lines[i].split(' ');
        item.size = Number(size);
        if (item.oid !== oid || type !== 'blob' || !Number.isSafeInteger(item.size) || item.size < 0)
            throw new Error('Cannot read staged blob ' + item.file);
        return item.size <= maxFileSize;
    });
}

/** Group small files to bound memory and avoid creating a Git process per path. */
export async function* readBlobs(root: string, refs: BlobRef[], current: () => boolean) {
    for (let i = 0; i < refs.length && current(); ) {
        const start = i;
        let limit = 0;
        while (i < refs.length && (i === start || limit + refs[i].size + 128 <= batchSize))
            limit += refs[i++].size + 128;
        const batch = refs.slice(start, i);
        const data = await catFile(
            root,
            '--batch',
            batch.map((item) => item.oid),
            limit
        );
        let offset = 0;
        for (const ref of batch) {
            if (!current()) return;
            const end = data.indexOf(10, offset);
            if (
                end < 0 ||
                data.toString('ascii', offset, end) !== ref.oid + ' blob ' + ref.size ||
                data[end + 1 + ref.size] !== 10
            )
                throw new Error('Invalid Git batch response for ' + ref.file);
            const body = data.subarray(end + 1, end + 1 + ref.size);
            offset = end + ref.size + 2;
            if (body.includes(0)) continue;
            let text: string;
            try {
                text = new TextDecoder('utf-8', { fatal: true }).decode(body);
            } catch {
                continue;
            }
            yield { ref, text };
        }
    }
}
