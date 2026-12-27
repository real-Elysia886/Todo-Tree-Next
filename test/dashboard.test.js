require('ts-node/register/transpile-only');

const Module = require('module');

function loadDashboard(vscodeMock) {
    const resolved = require.resolve('../src/dashboard.ts');
    delete require.cache[resolved];

    const originalLoad = Module._load;
    Module._load = function (request, parent, isMain) {
        if (request === 'vscode') {
            return vscodeMock;
        }
        return originalLoad.call(this, request, parent, isMain);
    };

    try {
        return require('../src/dashboard.ts');
    } finally {
        Module._load = originalLoad;
    }
}

function createVscodeMock() {
    return {
        workspace: {
            workspaceFolders: [],
            getConfiguration() {
                return {
                    get(key, fallback) {
                        return fallback;
                    },
                    update() {
                        return Promise.resolve();
                    },
                };
            },
        },
        window: {
            createWebviewPanel() {
                return {
                    webview: {
                        html: '',
                        onDidReceiveMessage() {},
                    },
                    onDidDispose() {},
                    reveal() {},
                };
            },
        },
        ViewColumn: {
            One: 1,
        },
        ConfigurationTarget: {
            Workspace: 2,
        },
    };
}

QUnit.module('dashboard trend helpers', function () {
    QUnit.test('parses git log hashes and ISO dates', function (assert) {
        const trend = require('../src/trend.ts');

        assert.deepEqual(trend.parseGitLog('abc123 2026-05-26T10:20:30Z\nfff999 2026-05-25T01:02:03Z\n'), [
            { hash: 'abc123', date: '2026-05-26' },
            { hash: 'fff999', date: '2026-05-25' },
        ]);
    });

    QUnit.test('sums git grep count output', function (assert) {
        const trend = require('../src/trend.ts');

        assert.equal(trend.countGitGrepOutput('abc:src/a.ts:2\nabc:src/b.ts:5\n'), 7);
        assert.equal(trend.countGitGrepOutput('not-a-count\nabc:src/c.ts:3\n'), 3);
    });

    QUnit.test('escapes tags before building git grep pattern', function (assert) {
        const trend = require('../src/trend.ts');

        assert.equal(trend.buildGitGrepPattern(['TODO', '[ ]', '[x]', 'A+B']), 'TODO|\\[ \\]|\\[x\\]|A\\+B');
    });

    QUnit.test('shell uses unique CSP nonces and local resources', (assert) => {
        const dashboard = loadDashboard(createVscodeMock());
        const template = require('fs').readFileSync(
            require('path').join(__dirname, '../webview/dashboard.html'),
            'utf8'
        );
        const shell = () => dashboard.renderShell(template, 'script.js', 'styles.css', 'vscode-resource:', 'zh-cn');
        const html = shell();
        const nonce = html.match(/script-src 'nonce-([a-f0-9]{32})'/)[1];
        assert.ok(html.includes('lang="zh-CN"'));
        assert.ok(html.includes("default-src 'none'"));
        assert.ok(html.includes('<script nonce="' + nonce + '" src="script.js">'));
        assert.ok(html.includes('data-command="review"'));
        assert.notOk(html.includes('onclick='));
        assert.notOk(shell().includes(nonce));
    });

    QUnit.test('keeps shell and refreshes data, ignores obsolete row ids', async (assert) => {
        const { ResultIndex, ScanSession } = require('../src/searchResults.ts');
        const mock = createVscodeMock();
        const updates = [],
            opened = [];
        let receive, dispose;
        const webview = {
            onDidReceiveMessage(callback) {
                receive = callback;
            },
            postMessage(msg) {
                updates.push(msg);
            },
            asWebviewUri: (uri) => uri.fsPath,
            cspSource: 'vscode-resource:',
        };
        mock.window.createWebviewPanel = () => ({
            webview,
            onDidDispose(callback) {
                dispose = callback;
            },
        });
        mock.env = { language: 'en' };
        mock.Uri = { joinPath: (base, ...args) => ({ fsPath: require('path').join(base.fsPath, ...args) }) };
        mock.workspace.asRelativePath = (uri) => uri.fsPath;
        mock.workspace.openTextDocument = async (uri) => ({ uri, validatePosition: (p) => p });
        mock.window.showTextDocument = async (doc) => opened.push(doc.uri.fsPath);
        mock.window.showErrorMessage = (message) => assert.ok(false, message);
        mock.Position = class {};
        mock.Range = class {};
        mock.ViewColumn = { One: 1, Beside: 2 };
        const dashboard = loadDashboard(mock);
        const config = require('../src/config.ts');
        const { showFilterCaseSensitive, scanMode } = config;
        config.showFilterCaseSensitive = () => false;
        config.scanMode = () => 'workspace';
        const session = new ScanSession();
        const index = new ResultIndex();
        for (const file of ['a.ts', 'b.ts'])
            index.add({
                uri: { toString: () => file, fsPath: file },
                match: '// TODO work',
                scanner: { tag: 'TODO', priority: 'none' },
                line: 1,
                column: 1,
            });
        session.start('workspace').commit(index);
        try {
            dashboard.show(
                {
                    extensionUri: { fsPath: require('path').resolve(__dirname, '..') },
                    workspaceState: { get: (_, v) => v },
                    subscriptions: [],
                },
                session,
                {}
            );
            const shell = webview.html;
            await receive({ command: 'ready' });
            const first = updates.at(-1);
            assert.equal(first.rows.length, 2);
            await receive({ command: 'view', value: { query: 'file:b', order: 'file', page: 0 } });
            assert.equal(updates.at(-1).rows[0].file, 'b.ts');
            await receive({ command: 'open', revision: first.revision, value: 0 });
            await receive({ command: 'open', revision: updates.at(-1).revision, value: 'a.ts' });
            assert.deepEqual(opened, []);
            await receive({ command: 'open', revision: updates.at(-1).revision, value: 0 });
            assert.deepEqual(opened, ['b.ts']);
            dashboard.refresh();
            await receive({ command: 'open', revision: updates.at(-1).revision, value: 0 });
            assert.deepEqual(opened, ['b.ts']);
            assert.equal(webview.html, shell);
        } finally {
            dispose?.();
            Object.assign(config, { showFilterCaseSensitive, scanMode });
        }
    });
});
