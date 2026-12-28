import { it, expect, vi } from 'vitest';
import {
    chmodSync,
    linkSync,
    statSync,
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Marks } from '../src/marks/service.js';
import { dataFile } from '../../core/markReader.js';
import { capture } from '../../core/markLocation.js';

it('rejects linked source, database, journal or data directory and unsafe POSIX permissions', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'store-safety-')));
    const root = join(base, 'project'),
        home = join(base, 'private');
    mkdirSync(root);
    vi.stubEnv('TODO_TREE_MARK_HOME', home);
    try {
        const m = new Marks(root);
        m.close();
        const file = dataFile(root);
        const external = join(base, 'external');
        writeFileSync(external, 'private');
        linkSync(external, join(root, 'linked.ts'));
        expect(() => capture(root, { file: 'linked.ts', line: 1 })).toThrow();
        const copy = join(base, 'linked');
        linkSync(file, copy);
        expect(() => new Marks(root)).toThrow('Unsafe');
        rmSync(copy);
        linkSync(external, file + '-wal');
        expect(() => new Marks(root)).toThrow('Unsafe');
        rmSync(file + '-wal');
        if (process.platform !== 'win32') {
            expect(statSync(file).mode & 0o777).toBe(0o600);
            expect(statSync(home).mode & 0o077).toBe(0);
            chmodSync(home, 0o777);
            expect(() => new Marks(root)).toThrow('private');
            chmodSync(home, 0o700);
        }
        const link = join(base, 'redirect');
        symlinkSync(home, link, process.platform === 'win32' ? 'junction' : 'dir');
        vi.stubEnv('TODO_TREE_MARK_HOME', link);
        expect(() => new Marks(root)).toThrow();
    } finally {
        vi.unstubAllEnvs();
        rmSync(base, { recursive: true, force: true, maxRetries: 4 });
    }
});
