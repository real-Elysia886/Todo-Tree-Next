import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { loadAnnotations, addAnnotations, clearAnnotations } from '../src/annotations.js';
import { FileWatcher } from '../src/watcher.js';

describe('annotations', () => {
    const tmpDir = path.join(os.tmpdir(), 'todo-tree-mcp-annotations-test-' + Date.now());

    beforeEach(() => {
        fs.mkdirSync(tmpDir, { recursive: true });
    });

    afterEach(() => {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('observes an existing store, coalesces saves and stops polling on unsubscribe', async () => {
        addAnnotations(tmpDir, [{ file: 'a.ts', line: 1, message: 'First' }]);
        const notify = vi.fn();
        vi.useFakeTimers();
        const watcher = new FileWatcher(tmpDir, notify, 'annotations');
        try {
            await watcher.start();
            await watcher.start();
            vi.advanceTimersByTime(1200);
            expect(notify).not.toHaveBeenCalled();
            addAnnotations(tmpDir, [{ file: 'a.ts', line: 2, message: 'Second' }]);
            vi.advanceTimersByTime(800);
            expect(notify).toHaveBeenCalledWith('annotations');
            clearAnnotations(tmpDir);
            watcher.annotationsSaved();
            vi.advanceTimersByTime(1200);
            expect(notify).toHaveBeenCalledTimes(2);
            addAnnotations(tmpDir, [{ file: 'a.ts', line: 3, message: 'Pending' }]);
            vi.advanceTimersByTime(400);
            await watcher.stop();
            expect(vi.getTimerCount()).toBe(0);
            vi.advanceTimersByTime(1200);
            expect(notify).toHaveBeenCalledTimes(2);
        } finally {
            await watcher.stop();
            vi.useRealTimers();
        }
    });

    it('does not overwrite a damaged or newer annotation store', () => {
        const dir = path.join(tmpDir, '.todo-tree');
        fs.mkdirSync(dir);
        const file = path.join(dir, 'annotations.json');
        for (const data of ['{', '{"version":2,"annotations":[]}']) {
            fs.writeFileSync(file, data);
            expect(() => clearAnnotations(tmpDir)).toThrow();
            expect(fs.readFileSync(file, 'utf8')).toBe(data);
        }
    });

    it('rejects empty sources without changing the persisted bytes', () => {
        addAnnotations(
            tmpDir,
            ['A', 'B'].map((source) => ({ file: 'a.ts', line: 1, message: 'Test', source }))
        );
        const file = path.join(tmpDir, '.todo-tree', 'annotations.json'),
            before = fs.readFileSync(file);
        for (const source of ['', ' ', '\t']) {
            expect(() => clearAnnotations(tmpDir, source)).toThrow();
            expect(fs.readFileSync(file)).toEqual(before);
        }
        expect(clearAnnotations(tmpDir, 'A')).toBe(1);
        expect(loadAnnotations(tmpDir).annotations[0].source).toBe('B');
    });

    it('loads empty annotations when no file exists', () => {
        const store = loadAnnotations(tmpDir);
        expect(store.version).toBe(1);
        expect(store.annotations).toEqual([]);
    });

    it('adds annotations and persists to file', () => {
        const count = addAnnotations(tmpDir, [
            { file: 'src/test.ts', line: 10, message: 'Test annotation', severity: 'warning', source: 'test' },
        ]);
        expect(count).toBe(1);

        const store = loadAnnotations(tmpDir);
        expect(store.annotations).toHaveLength(1);
        expect(store.annotations[0].file).toBe('src/test.ts');
        expect(store.annotations[0].message).toBe('Test annotation');
        expect(store.annotations[0].timestamp).toBeDefined();
    });

    it('clears all annotations', () => {
        addAnnotations(tmpDir, [
            { file: 'a.ts', line: 1, message: 'A' },
            { file: 'b.ts', line: 2, message: 'B' },
        ]);
        const cleared = clearAnnotations(tmpDir);
        expect(cleared).toBe(2);

        const store = loadAnnotations(tmpDir);
        expect(store.annotations).toEqual([]);
    });

    it('clears annotations by source', () => {
        addAnnotations(tmpDir, [
            { file: 'a.ts', line: 1, message: 'A', source: 'claude' },
            { file: 'b.ts', line: 2, message: 'B', source: 'codex' },
        ]);
        const cleared = clearAnnotations(tmpDir, 'claude');
        expect(cleared).toBe(1);

        const store = loadAnnotations(tmpDir);
        expect(store.annotations).toHaveLength(1);
        expect(store.annotations[0].source).toBe('codex');
    });

    it('creates .todo-tree directory if needed', () => {
        addAnnotations(tmpDir, [{ file: 'x.ts', line: 1, message: 'X' }]);
        expect(fs.existsSync(path.join(tmpDir, '.todo-tree', 'annotations.json'))).toBe(true);
    });
});
