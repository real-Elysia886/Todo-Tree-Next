// Compare the release scanner with an optional original binary on a local Git fixture.
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { performance } = require('node:perf_hooks');

const count = 64;
const iterations = Number(process.env.ROUNDS || 9);
assert(Number.isSafeInteger(iterations) && iterations > 0);
const binaries = {
    candidate: path.resolve(
        __dirname,
        '../scanner/target/release',
        process.platform === 'win32' ? 'todo-scanner.exe' : 'todo-scanner'
    ),
};
if (process.env.BASELINE) binaries.baseline = path.resolve(process.env.BASELINE);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-tree-context-'));
const config = path.resolve(__dirname, 'config.json');
const options = { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 90000 };
const git = (...args) =>
    execFileSync(
        'git',
        ['-c', 'core.autocrlf=false', '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args],
        options
    );
const output = {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    files: count,
    tasks: count,
    iterations,
    warmup: 1,
};
try {
    git('init', '-q', '-b', 'main');
    for (let i = 0; i < count; i++)
        fs.writeFileSync(path.join(root, 'item ' + i + '.ts'), '// TODO P1 @ana #api item ' + i + '\n');
    git('add', '.');
    git('commit', '-qm', 'fixture', '--no-gpg-sign');
    git('mv', 'item 0.ts', 'renamed.ts');
    git('commit', '-qm', 'move', '--no-gpg-sign');
    for (let i = -1; i < iterations; i++) {
        const pairs = Object.entries(binaries);
        if (i % 2 === 0) pairs.reverse();
        for (const [name, binary] of pairs) {
            const begin = performance.now();
            const context = JSON.parse(
                execFileSync(binary, ['agent-context', '--root', root, '--config', config], options)
            );
            const duration = performance.now() - begin;
            assert.equal(context.summary.total, count);
            assert.equal(context.summary.highPriority, count);
            assert.equal(context.items.length, count);
            assert.equal(new Set(context.items.map((item) => item.relativePath)).size, count);
            assert(context.items.some((item) => item.relativePath === 'renamed.ts'));
            for (const item of context.items) {
                assert.equal(item.ageDays, 0);
                assert.equal(item.assignee, 'ana');
                assert.equal(item.line, 1);
            }
            if (i >= 0) (output[name] ??= { samples: [] }).samples.push(+duration.toFixed(2));
        }
    }
    for (const key of Object.keys(binaries)) {
        const sorted = [...output[key].samples].sort((a, b) => a - b);
        for (const p of [50, 95]) output[key]['p' + p] = sorted[Math.ceil((sorted.length * p) / 100) - 1];
    }
    const json = JSON.stringify(output, null, 2) + '\n';
    if (process.env.BENCH_OUTPUT) fs.writeFileSync(process.env.BENCH_OUTPUT, json);
    process.stdout.write(json);
} finally {
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('todo-tree-context-'))
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 4 });
}
