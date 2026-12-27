// Build and use the actual npm tarball with no path back to the original workspace.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');
const { pathToFileURL } = require('node:url');

const project = path.resolve(__dirname, '..');
const output = path.join(project, 'output', 'agent');
const pkg = require('../mcp/package.json');
const npm = (cwd, ...args) =>
    execFileSync(process.execPath, [process.env.npm_execpath, ...args], {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 120000,
    });
async function smoke(dir, archive) {
    fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"review-smoke","private":true}');
    npm(dir, 'install', '--no-audit', '--no-fund', '--ignore-scripts', '--prefer-offline', archive);
    const installed = path.join(dir, 'node_modules', pkg.name);
    const paths = Object.fromEntries(Object.entries(pkg.bin).map(([name, bin]) => [name, path.join(installed, bin)]));
    for (const [name, entry] of Object.entries(paths)) {
        assert(fs.readFileSync(entry, 'utf8').startsWith('#!/usr/bin/env node'), name + ' executable header');
        assert(
            fs.existsSync(path.join(dir, 'node_modules', '.bin', name + (process.platform === 'win32' ? '.cmd' : ''))),
            name + ' bin link'
        );
    }
    const cwd = path.join(dir, 'workspace');
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(cwd, 'order.ts'), 'retry();');
    const env = {
        ...process.env,
        TMPDIR: dir,
        TMP: dir,
        TEMP: dir,
        TODO_TREE_MARK_HOME: path.join(dir, 'private'),
        TODO_TREE_SCANNER_PATH: path.join(dir, 'missing'),
    };
    const exec = (key, ...args) =>
        execFileSync(process.execPath, [paths[key], ...args], {
            cwd,
            env,
            windowsHide: true,
            timeout: 12000,
            encoding: 'utf8',
        });
    const cli = (...args) => exec('todo-tree-marks', ...args);
    assert.match(cli('store-id').trim(), /^[a-f0-9]{64}$/);
    assert.equal(JSON.parse(cli('policy')).mode, 'manual');
    assert.match(exec('todo-tree-check', '--help'), /staged/);
    const review = path.join(dir, 'patch-review');
    fs.mkdirSync(review);
    const git = (...args) => execFileSync('git', args, { cwd: review, windowsHide: true });
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(review, 'main.ts'), '// TODO P2 @lin\n');
    git('add', '.');
    const report = JSON.parse(exec('todo-tree-check', '--root', review, '--staged', '--format', 'json'));
    assert.equal(report.policy.passed, true);
    assert.equal(report.added.length, 1);
    assert.equal(report.added[0].task, '// TODO P2 @lin');
    const entry = paths['todo-tree-marks'];
    const child = spawn(process.execPath, [entry, 'demo', '--lang', 'en'], {
        cwd,
        env,
        stdio: ['ignore', 'pipe', 'inherit'],
        windowsHide: true,
    });
    const lines = createInterface({ input: child.stdout });
    const timeout = setTimeout(() => child.kill(), 12000);
    try {
        let url;
        for await (const line of lines) {
            if (line.startsWith('http://127.0.0.1:')) {
                url = new URL(line);
                break;
            }
        }
        assert(url, 'Failed to start installed workbench');
        for (const asset of ['/', '/app.css', '/app.js']) {
            const r = await fetch(url.origin + asset);
            assert(r.ok, asset);
            assert((await r.text()).length > 500);
        }
        const res = await fetch(url.origin + '/api/list', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-todo-session': url.hash.slice(1), origin: url.origin },
            body: '{}',
        });
        assert.equal((await res.json()).total, 4);
    } finally {
        clearTimeout(timeout);
        lines.close();
        if (child.exitCode === null && child.signalCode === null) {
            const ended = once(child, 'exit');
            child.kill();
            await ended;
        }
    }
    const sdk = path.join(dir, 'node_modules', '@modelcontextprotocol', 'sdk', 'dist', 'esm', 'client');
    const { Client } = await import(pathToFileURL(path.join(sdk, 'index.js')));
    const { StdioClientTransport } = await import(pathToFileURL(path.join(sdk, 'stdio.js')));
    const client = new Client({ name: 'Package smoke fixture', version: '1' });
    try {
        await client.connect(
            new StdioClientTransport({
                command: process.execPath,
                args: [paths['todo-tree-mcp'], cwd],
                cwd,
                env: {
                    TODO_TREE_MARK_HOME: env.TODO_TREE_MARK_HOME,
                    TODO_TREE_SCANNER_PATH: env.TODO_TREE_SCANNER_PATH,
                },
            })
        );
        assert.equal(client.getServerVersion().version, pkg.version);
        const read = await client.callTool({ name: 'get_mark_policy', arguments: {} });
        assert.equal(read.structuredContent.mode, 'manual');
        const result = await client.callTool({
            name: 'create_mark',
            arguments: { file: 'order.ts', line: 1, kind: 'uncertain', reason: 'Check retry', verification: 'Replay' },
        });
        assert.equal(result.structuredContent.status, 'approval_required');
        assert.equal(JSON.parse(cli('list')).total, 0);
        assert.deepEqual(fs.readdirSync(cwd), ['order.ts']);
    } finally {
        await client.close();
    }
}
async function main() {
    fs.mkdirSync(output, { recursive: true });
    const [report] = JSON.parse(
        npm(project, 'pack', './mcp', '--ignore-scripts', '--json', '--pack-destination', output)
    );
    const paths = report.files.map((f) => f.path);
    for (const asset of [
        'workbench/index.html',
        'workbench/app.css',
        'workbench/app.js',
        'SKILL.md',
        'LICENSE',
        'README.md',
        ...Object.values(pkg.bin),
    ])
        assert(paths.includes(asset), 'Missing ' + asset);
    for (const p of paths)
        assert(
            /^(?:dist\/(?:core|mcp\/src)(?:\/marks)?\/[\w.-]+\.(?:js|d\.ts)|workbench\/(?:index\.html|app\.(?:css|js))|package\.json|README\.md|SKILL\.md|LICENSE)$/.test(
                p
            ),
            'Unexpected ' + p
        );
    const dir = fs.mkdtempSync(path.join(tmpdir(), 'todo-tree-installed-'));
    try {
        await smoke(dir, path.join(output, report.filename));
        console.log('Verified installed CLI, MCP, browser assets and demo in ' + report.filename);
    } finally {
        if (path.dirname(dir) === path.resolve(tmpdir()) && path.basename(dir).startsWith('todo-tree-installed-'))
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
    }
}
main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
