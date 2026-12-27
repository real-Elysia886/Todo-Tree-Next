import { metadataOf, isOverdue, todayUtc } from '../../core/tasks.js';
import { loadConfig } from '../src/config.js';
import { getAgentContext } from '../src/scanner.js';
import { describe, expect, it } from 'vitest';
import Ajv2020 from 'ajv/dist/2020.js';

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type JsonObject = Record<string, unknown>;

function repoRoot(): string {
    return path.resolve(process.cwd(), '..');
}

function scannerExecutable(): string {
    const exe = process.platform === 'win32' ? 'todo-scanner.exe' : 'todo-scanner';
    const root = repoRoot();
    const candidates = [
        path.join(root, 'scanner', 'target', 'release', exe),
        path.join(root, 'scanner', 'target', 'debug', exe),
        path.join(root, 'dist', 'bin', exe),
    ];
    const found = candidates.find((candidate) => fs.existsSync(candidate));
    if (!found) {
        throw new Error('todo-scanner executable not found; run npm run scanner:build before contract tests');
    }
    return found;
}

function collectKeys(value: unknown, keys: Set<string>): void {
    if (Array.isArray(value)) {
        value.forEach((item) => collectKeys(item, keys));
        return;
    }

    if (value && typeof value === 'object') {
        Object.entries(value as JsonObject).forEach(([key, child]) => {
            keys.add(key);
            collectKeys(child, keys);
        });
    }
}

describe('Agent Context contract', () => {
    it('matches the published schema and uses camelCase field names', async () => {
        const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-tree-agent-contract-'));
        try {
            const src = path.join(root, 'src');
            fs.mkdirSync(src, { recursive: true });
            fs.writeFileSync(
                path.join(src, 'app.ts'),
                [
                    'export function login() {',
                    '  // TODO:P0 fix auth bypass @alice due:2099-01-01 #security',
                    '  // FIXME P1 handle token refresh',
                    '}',
                    '- [x] P0 done due:2000-01-01',
                ].join('\n'),
                'utf8'
            );

            const schema = JSON.parse(
                fs.readFileSync(path.join(repoRoot(), 'docs', 'schemas', 'agent-context.schema.json'), 'utf8')
            );
            const validate = new Ajv2020({ allErrors: true, strict: true }).compile(schema);
            const config = { ...loadConfig(root), scannerPath: scannerExecutable() };
            const context = await getAgentContext(root, config);
            const legacy = await getAgentContext(root, config, 1);
            const oldSchema = JSON.parse(
                fs.readFileSync(path.join(repoRoot(), 'docs', 'schemas', 'agent-context-v1.schema.json'), 'utf8')
            );
            const oldValidate = new Ajv2020({ allErrors: true, strict: true }).compile(oldSchema);
            expect(oldValidate(legacy), JSON.stringify(oldValidate.errors)).toBe(true);
            expect(legacy.items.map((i) => i.tag)).toEqual(context.items.map((i) => i.tag));
            expect(legacy.items[2].recommendedAction).toBe('schedule-maintenance');
            expect(legacy.schemaVersion).toBe(1);
            expect(oldValidate(context)).toBe(false);
            expect(validate(context), JSON.stringify(validate.errors, null, 2)).toBe(true);
            expect(context.schemaVersion).toBe(2);
            expect(context.summary.total).toBe(3);
            expect(context.summary.highPriority).toBe(2);
            expect(context.items.map((item) => item.recommendedOrder)).toEqual([1, 2, 3]);
            expect(context.summary.overdue).toBe(0);
            expect(context.summary.unassigned).toBe(1);
            expect(context.items[2].recommendedAction).toBe('completed');

            const first = context.items[0];
            expect(first.relativePath).toBe('src/app.ts');
            expect(first.priority).toBe('P0');
            expect(first.assignee).toBe('alice');
            expect(first.dueDate).toBe('2099-01-01');
            expect(first.labels).toEqual(['security']);
            expect(first.recommendedAction).toBe('fix-first');
            expect(first.contextSnippet).toContain('TODO:P0');

            const keys = new Set<string>();
            collectKeys(context, keys);
            expect([...keys].filter((key) => key.includes('_'))).toEqual([]);
            fs.writeFileSync(
                path.join(src, 'app.ts'),
                '[X] P0 done\n// [X] P0 done\n- [X] // TODO P0 done due:2000-01-01\n'
            );
            const completed = await getAgentContext(root, config);
            expect(validate(completed)).toBe(true);
            expect(completed.summary).toMatchObject({ total: 3, highPriority: 0, unassigned: 0, overdue: 0 });
            expect(completed.items.every((i) => i.tag === '[x]' && i.recommendedAction === 'completed')).toBe(true);
            fs.writeFileSync(
                path.join(src, 'app.ts'),
                '// TODO a due:2024-02-29，后续说明\n// TODO b due:2025-02-29 due:2024-02-29。继续\n// TODO c due:2024-02-29　更多\n// TODO d due:2024-02-29invalid'
            );
            const dates = await getAgentContext(root, config);
            expect(dates.items.filter((i) => i.dueDate === '2024-02-29')).toHaveLength(3);
            for (const task of dates.items) expect(task.dueDate).toBe(metadataOf(task.text).dueDate);
            const date = todayUtc();
            const prior = new Date(Date.parse(date + 'T00:00:00Z') - 86400000).toISOString().slice(0, 10);
            const rows = [
                '// TODO P1 @陈 #接口 due:' + date + '，今天',
                '// TODO P2 @lin.dev #bug due:' + prior + '。昨天',
            ];
            fs.writeFileSync(path.join(src, 'app.ts'), rows.join('\n'));
            const daily = await getAgentContext(root, config);
            // Cross-check the very same comment through the editor and native adapters.
            for (const task of daily.items) {
                const meta = metadataOf(rows[task.line - 1]);
                expect(task).toMatchObject(meta);
            }
            expect(daily.items).toHaveLength(rows.length);
            if (date === todayUtc()) {
                expect(daily.summary.overdue).toBe(rows.map(metadataOf).filter((m) => isOverdue(m, date)).length);
                expect(daily.summary.overdue).toBe(1);
            }
        } finally {
            fs.rmSync(root, { recursive: true, force: true });
        }
    });
});
