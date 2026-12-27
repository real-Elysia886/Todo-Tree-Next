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
    let checkedTarget = false;
    const required = new Map([
        ['extension/dist/bin/' + exe, 'scanner/target/release/' + exe],
        ...[
            'docs/RELIABILITY.md',
            'dist/dashboard.js',
            'dist/extension.js',
            'dist/markWorker.js',
            'dist/extension.js.LICENSE.txt',
            'resources/icons/license.txt',
            'resources/js-tokens.LICENSE.txt',
            'webview/dashboard.html',
            'webview/dashboard.css',
            'package.nls.zh-cn.json',
            'package.nls.json',
            'resources/inbox-en.png',
            'resources/inbox-cn.png',
        ].map((p) => ['extension/' + p, p]),
    ]);
    const allowed = new Set(['extension.vsixmanifest', '[Content_Types].xml']);
    const rules = fs.readFileSync('.vscodeignore', 'utf8').split(/\r?\n/);
    for (const rule of rules)
        if (rule.startsWith('!') && !rule.includes('*')) allowed.add('extension/' + rule.slice(1).toLowerCase());
    const bundled = fs.readFileSync('dist/extension.js', 'utf8');
    for (const [, notice] of bundled.matchAll(/For license information please see ([\w.-]+)/g)) {
        assert(required.has('extension/dist/' + notice), 'Unverified dependency notice ' + notice);
    }
    const archive = await promisify(yauzl.open)(out, { lazyEntries: true });
    const read = promisify(archive.openReadStream.bind(archive));
    try {
        await new Promise((resolve, reject) => {
            archive.on('error', reject);
            archive.once('end', resolve);
            archive.on('entry', (entry) => {
                (async () => {
                    const name = entry.fileName;
                    if (name === 'extension.vsixmanifest') {
                        const xml = (await buffer(await read(entry))).toString('utf8');
                        assert(xml.includes('TargetPlatform="' + target + '"'), 'Wrong VSIX target');
                        assert(xml.includes('Version="' + manifest.version + '"'), 'Wrong VSIX version');
                        checkedTarget = true;
                    }
                    const native = name.startsWith('extension/dist/bin/');
                    if (native) {
                        assert(required.has(name), 'Unexpected scanner ' + name);
                        if (process.platform !== 'win32')
                            assert((entry.externalFileAttributes >>> 16) & 0o111, 'Missing executable bit');
                    }
                    const asset =
                        /^extension\/resources\/(?:button-icons|icons\/(?:dark|light))\/[a-z-]+\.(?:png|svg)$/.test(
                            name
                        );
                    assert(allowed.has(name) || allowed.has(name.toLowerCase()) || asset, 'Unexpected file ' + name);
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
        assert(checkedTarget, 'No VSIX manifest');
        assert.deepEqual([...required.keys()], [], 'Missing VSIX assets');
    } finally {
        archive.close();
    }
    console.log('Verified target, native binary, dependency notices and allowed assets in ' + out);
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
