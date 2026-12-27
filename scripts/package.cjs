// A VSIX with a native executable must advertise the same target as the build machine.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const { buffer } = require('node:stream/consumers');
const yauzl = require('yauzl');
const manifest = require('../package.json');

async function pack(extractTo) {
    const platform =
        process.platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime
            ? 'alpine'
            : process.platform;
    const target = platform + '-' + process.arch;
    const out = manifest.name + '-' + target + '-' + manifest.version + '.vsix';
    const vsce = path.resolve(path.dirname(require.resolve('@vscode/vsce/package.json')), 'vsce');
    execFileSync(process.execPath, [vsce, 'package', '--no-dependencies', '--target', target, '--out', out], {
        stdio: 'inherit',
    });
    const exe = platform === 'win32' ? 'todo-scanner.exe' : 'todo-scanner';
    const required = new Map([
        ['extension/dist/bin/' + exe, 'scanner/target/release/' + exe],
        ...[
            'dist/dashboard.js',
            'dist/extension.js',
            'webview/dashboard.html',
            'webview/dashboard.css',
            'package.nls.zh-cn.json',
            'package.nls.json',
            'resources/inbox-en.png',
            'resources/inbox-cn.png',
        ].map((p) => ['extension/' + p, p]),
    ]);
    const archive = await promisify(yauzl.open)(out, { lazyEntries: true });
    const read = promisify(archive.openReadStream.bind(archive));
    try {
        await new Promise((resolve, reject) => {
            archive.on('error', reject);
            archive.once('end', resolve);
            archive.on('entry', (entry) => {
                (async () => {
                    const name = entry.fileName;
                    const native = name.startsWith('extension/dist/bin/');
                    if (native) {
                        assert(required.has(name), 'Unexpected scanner ' + name);
                        if (process.platform !== 'win32')
                            assert((entry.externalFileAttributes >>> 16) & 0o111, 'Missing executable bit');
                    }
                    assert(
                        !/\.(ts|map|sqlite|tgz)$|^extension\/(bin|node_modules|output|test|mcp|todo-tree-master)\//.test(name) &&
                            (!name.endsWith('.txt')||name==='extension/License.txt'),
                        'Unexpected file ' + name
                    );
                    if (extractTo && name.startsWith('extension/') && !name.endsWith('/')) {
                        const file = path.resolve(extractTo, name);
                        assert(
                            file.startsWith(path.join(extractTo, 'extension') + path.sep),
                            'Unexpected path ' + name
                        );
                        fs.mkdirSync(path.dirname(file), { recursive: true });
                        fs.writeFileSync(file, await buffer(await read(entry)), {
                            flag: 'wx',
                            mode: native ? 0o755 : 0o644,
                        });
                    }
                    if (required.has(name)) {
                        const actual = await buffer(await read(entry));
                        assert(
                            actual.length && actual.equals(fs.readFileSync(required.get(name))),
                            'Build mismatch in ' + name
                        );
                        required.delete(name);
                    }
                    archive.readEntry();
                })().catch(reject);
            });
            archive.readEntry();
        });
        assert.deepEqual([...required.keys()], [], 'Missing VSIX assets');
    } finally {
        archive.close();
    }
    console.log('Verified native binary and dashboard assets in ' + out);
}

async function main() {
    if (!process.argv.includes('--test')) return pack();
    assert(process.env.VSCODE_EXECUTABLE, 'Set VSCODE_EXECUTABLE to your VS Code desktop executable');
    const temp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'todo-tree-package-'));
    try {
        await pack(temp);
        execFileSync(process.execPath, [path.join(__dirname, 'test-host.cjs')], {
            stdio: 'inherit',
            windowsHide: true,
            env: { ...process.env, EXTENSION_PATH: path.join(temp, 'extension') },
        });
    } finally {
        fs.rmSync(temp, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    }
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
