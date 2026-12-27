// Exercise real VS Code commands against a disposable repo with a separate profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync, execFileSync } = require('node:child_process');

const executable = process.env.VSCODE_EXECUTABLE;
assert(
    executable && fs.existsSync(executable),
    'Set VSCODE_EXECUTABLE to the absolute path of the VS Code desktop executable'
);
const extension = path.resolve(process.env.EXTENSION_PATH || path.join(__dirname, '..'));
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-tree-host-'));
const root = path.join(sandbox, 'fixture');
const git = (...args) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: root, windowsHide: true });
try {
    fs.mkdirSync(root);
    git('init', '-q', '-b', 'main');
    const file = path.join(root, '中文 file.ts');
    fs.writeFileSync(file, 'let a=1;\n// TODO P0 staged @alice #api due:2000-01-01\n');
    git('add', '.');
    fs.writeFileSync(file, '// FIXME P2 working @lin\n');
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    // Electron may drop empty environment values and leave an incomplete Git config pair.
    for (const key of Object.keys(env)) if (/^GIT_CONFIG_(COUNT|KEY_\d+|VALUE_\d+)$/.test(key)) delete env[key];
    const child = spawnSync(
        executable,
        [
            '--disable-extensions',
            '--disable-workspace-trust',
            '--skip-welcome',
            '--skip-release-notes',
            '--disable-updates',
            '--disable-telemetry',
            '--user-data-dir=' + path.join(sandbox, 'profile'),
            '--extensions-dir=' + path.join(sandbox, 'extensions'),
            '--extensionDevelopmentPath=' + extension,
            '--extensionTestsPath=' + path.join(__dirname, 'host-suite.cjs'),
            root,
        ],
        { stdio: 'inherit', windowsHide: true, timeout: 90000, env }
    );
    if (child.error) throw child.error;
    assert.equal(child.status, 0, 'VS Code integration tests failed');
    assert(fs.existsSync(path.join(sandbox, 'passed')), 'Extension host did not finish tests');
    console.log('VS Code host checks passed.', fs.readFileSync(path.join(sandbox, 'passed'), 'utf8'));
} finally {
    if (path.dirname(sandbox) === path.resolve(os.tmpdir()) && path.basename(sandbox).startsWith('todo-tree-host-')) {
        fs.rmSync(sandbox, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
    }
}
