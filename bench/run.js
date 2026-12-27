// One fresh daemon per sample. Process startup and JSON decoding are included.
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const generate = require('./generate-corpus');
const config = require('./config.json');

const exe = process.platform === 'win32' ? 'todo-scanner.exe' : 'todo-scanner';
const candidate = path.resolve(__dirname, '../scanner/target/release', exe);
const binaries = { candidate };
if (process.env.BASELINE) binaries.baseline = path.resolve(process.env.BASELINE);
const iterations = Number(process.env.ROUNDS || 15);
assert(Number.isSafeInteger(iterations) && iterations > 0, 'ROUNDS must be a positive integer');
for (const file of Object.values(binaries)) assert(fs.existsSync(file), 'Build this scanner first: ' + file);

function verify(result, single) {
    assert.equal(result.scanned_files, single ? 1 : 5000);
    assert.equal(result.total_items, single ? 1 : 500);
    assert.equal(result.items.length, result.total_items);
    const seen = new Set();
    for (const row of result.items) {
        const id = Number(path.basename(row.file).match(/^file_(\d+)\.js$/)[1]);
        assert(id >= 0 && id < (single ? 1 : 5000) && id % 10 === 0 && !seen.has(id));
        seen.add(id);
        assert.equal(row.line, (id % 100) + 1);
        assert.equal(row.tag, ['TODO', 'FIXME', 'BUG', 'HACK'][(id / 10) % 4]);
        assert.equal(row.priority, 'P1');
        assert.equal(row.assignee, 'dev');
    }
}

async function sample(binary, root, single) {
    const start = performance.now();
    const proc = spawn(binary, ['daemon'], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] });
    const deadline = setTimeout(() => proc.kill(), 60000);
    const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
    const file = path.join(root, 'src/mod0/file_0.js');
    async function send(id, method, params) {
        proc.stdin.write(JSON.stringify({ id, method, params }) + '\n');
        const { value, done } = await lines.next();
        assert(!done, 'Daemon stopped before replying');
        const reply = JSON.parse(value);
        if (reply.error) throw new Error(reply.error);
        assert.equal(reply.id, id);
        return reply.result;
    }
    try {
        await send(1, 'initialize', { root, config });
        const first = await send(2, single ? 'scan-file' : 'scan-workspace', single ? { file } : {});
        const elapsed = performance.now() - start;
        verify(first, single);
        if (single) return { first_file_ms: elapsed };
        const warm = performance.now();
        const again = await send(3, 'scan-workspace', {});
        const warmElapsed = performance.now() - warm;
        verify(again, false);
        return { first_workspace_ms: elapsed, repeat_workspace_ms: warmElapsed };
    } finally {
        clearTimeout(deadline);
        proc.stdin.end();
        proc.kill();
    }
}

async function main() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-tree-bench-'));
    const results = {
        platform: process.platform,
        arch: process.arch,
        threads: os.cpus().length,
        node: process.version,
        files: 5000,
        tasks: 500,
        iterations,
        warmup: 1,
    };
    try {
        generate(root);
        for (let i = -1; i < iterations; i++) {
            const order = Object.entries(binaries);
            if (i % 2 === 0) order.reverse();
            for (const [name, binary] of order) {
                const run = { ...(await sample(binary, root, true)), ...(await sample(binary, root, false)) };
                if (i < 0) continue;
                results[name] ??= {};
                for (const [key, ms] of Object.entries(run)) (results[name][key] ??= []).push(+ms.toFixed(2));
            }
        }
        for (const name of Object.keys(binaries)) {
            for (const [key, values] of Object.entries(results[name])) {
                const sorted = [...values].sort((a, b) => a - b);
                const percentile = (p) => sorted[Math.ceil(p * sorted.length) - 1];
                results[name][key] = { p50: percentile(0.5), p95: percentile(0.95), samples: values };
            }
        }
        const json = JSON.stringify(results, null, 2) + '\n';
        if (process.env.BENCH_OUTPUT) fs.writeFileSync(process.env.BENCH_OUTPUT, json);
        process.stdout.write(json);
    } finally {
        if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('todo-tree-bench-')) {
            fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
        }
    }
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
