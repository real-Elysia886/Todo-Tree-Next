import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { scanWorkspace } from '../src/scanner.js';
import { loadConfig, ScannerConfig } from '../src/config.js';

function config(scannerPath: string, tags: string[]): ScannerConfig {
    return {
        tags,
        regex: '(//|#|<!--|;|/\\*|^|^[ \\t]*(-|\\d+.))\\s*($TAGS)',
        caseSensitive: true,
        excludeGlobs: [],
        includeGlobs: [],
        includeHiddenFiles: false,
        maxFileSize: 1024 * 1024,
        scannerPath,
    };
}

describe('scanner concurrency', () => {
    it('uses the native workspace for relative filters when launched through a directory alias', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-tree-alias-'));
        const root = path.join(tmp, 'vendor-parent', 'project');
        const alias = path.join(tmp, 'alias');
        try {
            fs.mkdirSync(path.join(root, 'src'), { recursive: true });
            fs.writeFileSync(path.join(root, 'src', 'app.ts'), '// TODO check\n');
            fs.symlinkSync(root, alias, process.platform === 'win32' ? 'junction' : 'dir');
            const matches = await scanWorkspace(
                alias,
                config(loadConfig(root).scannerPath, ['TODO']),
                (_, file) => file === 'src/app.ts'
            );
            expect(matches).toHaveLength(1);
            expect(matches[0].fsPath).toBe(fs.realpathSync.native(path.join(root, 'src', 'app.ts')));
        } finally {
            fs.rmSync(tmp, { recursive: true, force: true });
        }
    });

    it('uses isolated temporary config files for concurrent scans', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-tree-scanner-concurrency-'));
        try {
            fs.writeFileSync(path.join(root, 'a.js'), '// TODO one\n// FIXME two\n', 'utf8');
            const scannerPath = loadConfig(root).scannerPath;
            expect(fs.existsSync(scannerPath)).toBe(true);

            const [todoMatches, fixmeMatches] = await Promise.all([
                scanWorkspace(root, config(scannerPath, ['TODO'])),
                scanWorkspace(root, config(scannerPath, ['FIXME'])),
            ]);

            expect(todoMatches.map((match) => match.scanner.tag)).toEqual(['TODO']);
            expect(fixmeMatches.map((match) => match.scanner.tag)).toEqual(['FIXME']);
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
