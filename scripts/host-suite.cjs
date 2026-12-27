const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const vscode = require('vscode');

exports.run = async function run() {
    const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
    const extension = vscode.extensions.getExtension('real-Elysia886.elysia-todo-tree');
    assert.ok(extension);
    await extension.activate();
    const run = (id, ...args) => vscode.commands.executeCommand('todo-tree.' + id, ...args);
    const query = (query) => run('queryTasks', { query });
    async function expectCount(filter, count) {
        for (let i = 0; i < 60; i++) {
            const result = await query(filter);
            if (!result.busy && result.count === count) return;
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        assert.equal((await query(filter)).count, count, filter);
    }
    if (vscode.workspace.workspaceFolders.length === 2) {
        const roots = vscode.workspace.workspaceFolders.map((f) => f.uri.fsPath);
        assert.equal(path.basename(roots[1]), 'peer');
        const set = (key, value) =>
            vscode.workspace
                .getConfiguration('todo-tree.filtering')
                .update(key, value, vscode.ConfigurationTarget.Workspace);
        for (const dir of roots) {
            fs.mkdirSync(path.join(dir, 'src'));
            for (const [name, author] of [
                ['pay', 'pay'],
                ['skip', 'skip'],
            ])
                fs.writeFileSync(path.join(dir, 'src', name + '.ts'), '// TODO P1 @' + author + '\n');
            fs.writeFileSync(path.join(dir, 'outside.ts'), '// TODO @external\n');
            execFileSync('git', ['add', 'src', 'outside.ts'], { cwd: dir, windowsHide: true });
        }
        await set('includeGlobs', ['src/**']);
        await set('excludeGlobs', ['src/skip.ts']);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const edit = await vscode.window.showTextDocument(
            await vscode.workspace.openTextDocument(path.join(roots[1], 'src', 'pay.ts'))
        );
        await edit.edit((e) => e.insert(new vscode.Position(0, 0), '// TODO P2 @local\n'));
        for (const scope of ['refresh', 'scanChangedFilesOnly', 'scanStagedFilesOnly']) {
            const result = await run(scope);
            assert.ok(result?.scope, JSON.stringify(result));
            const rows = await query('path:src/pay.ts -path:vendor owner:pay');
            assert.equal(rows.count, 2, JSON.stringify(rows));
            assert.equal((await query('owner:skip')).count, 0);
            assert.equal((await query('owner:external')).count, 0);
            assert.equal((await query('owner:local')).count, scope === 'refresh' ? 1 : 0);
        }
        await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
        await set('excludeGlobs', []);
        await new Promise((resolve) => setTimeout(resolve, 500));
        await run('scanStagedFilesOnly');
        assert.equal((await query('owner:skip')).count, 2);
        fs.writeFileSync(path.join(root, '..', 'multi-passed'), vscode.version);
        return;
    }
    await run('refresh');
    const workspace = await query('owner:lin');
    assert.equal(workspace.scope, 'workspace');
    assert.equal(workspace.count, 1);
    assert.equal(workspace.rows[0].tag, 'FIXME');
    assert.equal(vscode.workspace.isTrusted, true);
    const changed = await run('scanChangedFilesOnly');
    assert.equal(changed?.scope, 'changed', JSON.stringify(changed));
    assert.equal((await query('owner:lin')).scope, 'changed');
    assert.equal((await query('owner:lin')).count, 1);
    const index = await run('scanStagedFilesOnly');
    assert.equal(index?.scope, 'staged', JSON.stringify(index));
    const staged = await query('owner:alice is:urgent label:api');
    assert.equal(staged.scope, 'staged');
    assert.equal(staged.count, 1);
    assert.equal(staged.rows[0].line, 2);
    assert.equal((await query('owner:lin')).count, 0);
    const file = vscode.Uri.file(path.join(root, '中文 file.ts'));
    const ref = execFileSync('git', ['rev-parse', ':中文 file.ts'], {
        cwd: root,
        windowsHide: true,
        encoding: 'utf8',
    }).trim();
    const snapshot = await vscode.workspace.openTextDocument(file.with({ scheme: 'todo-tree-index', query: ref }));
    assert.match(snapshot.getText(), /P0 staged/);
    const report = await run('reviewStaged');
    assert.equal(vscode.window.activeTextEditor.document.uri.scheme, 'todo-tree-report');
    assert.match(report, /REVIEW/);
    assert.match(report, /P0 staged/);
    assert.doesNotMatch(report, /working/);
    const context = await run('getAgentContext');
    assert.equal(context.summary.total, 1);
    assert.equal(context.items[0].assignee, 'lin');
    await run('openAgentContext');
    const preview = vscode.window.activeTextEditor.document;
    assert.equal(preview.languageId, 'json');
    assert.equal(preview.uri.scheme, 'todo-tree-report');
    assert.equal(JSON.parse(preview.getText()).items[0].assignee, 'lin');
    await run('openDashboard');
    await run('refresh');
    const editor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
    assert.equal(await run('refreshAgentMarks'), 1, 'read external marks in the packaged extension');
    const marks = () => vscode.languages.getDiagnostics(file).filter((d) => d.source === 'Todo Tree · Agent');
    assert.equal(marks()[0].range.start.line, 1, 'relocate on disk');
    assert.match(marks()[0].message, /Replay the test/);
    assert.doesNotMatch(marks()[0].message, /private-id/);
    const dense = vscode.Uri.file(path.join(root, 'dense.ts'));
    const denseEditor = await vscode.window.showTextDocument(
        await vscode.workspace.openTextDocument(dense),
        vscode.ViewColumn.Beside
    );
    const diagnostics = () =>
        vscode.languages.getDiagnostics(dense).filter((d) => String(d.message).includes('Dense '));
    const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    await settle(600);
    const times = [],
        gaps = [];
    let previous = performance.now();
    const timer = setInterval(() => {
        const now = performance.now();
        gaps.push(now - previous);
        previous = now;
    }, 10);
    try {
        for (let i = 0; i < 11; i++) {
            const start = performance.now();
            assert.equal(await run('refreshAgentMarks'), 531, 'all unique marks, none from repeated statements');
            times.push(performance.now() - start);
        }
    } finally {
        clearInterval(timer);
    }
    assert.equal(diagnostics().length, 530);
    assert.equal(new Set(diagnostics().map((d) => d.code)).size, 530);
    assert.ok(diagnostics().every((d) => d.range.start.line === 8001));
    const percentile = (values, p) => Math.round(values.sort((a, b) => a - b)[Math.ceil(p * values.length) - 1]);
    console.log(
        'Diagnostic refresh metrics',
        JSON.stringify({
            marks: 1061,
            samples: times.length,
            p50: percentile(times, 0.5),
            p95: percentile(times, 0.95),
            timerInterval: 10,
            gapP95: percentile(gaps, 0.95),
            maxGap: Math.round(Math.max(...gaps)),
        })
    );
    assert.equal(denseEditor.document.uri.toString(), dense.toString());
    const stale = run('refreshAgentMarks');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await stale;
    await settle(550);
    assert.equal(diagnostics().length, 0, 'no diagnostics after closing a visible file');
    assert.equal(await run('refreshAgentMarks'), 1);
    await editor.edit((edit) => edit.insert(new vscode.Position(1, 0), '// TODO! dirty @editor\n'));
    assert.equal(await run('refreshAgentMarks'), 0, 'avoid stale diagnostics in dirty documents');
    assert.equal(marks().length, 0);
    await expectCount('owner:editor', 1);
    await run('refresh');
    assert.equal((await query('owner:editor')).count, 1);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    await expectCount('owner:editor', 0);
    assert.equal((await query('owner:lin')).count, 1);
    const externalPath = path.join(root, 'outside-editor.ts');
    fs.writeFileSync(externalPath, '// TODO P2 external change @outside\n');
    await expectCount('owner:outside', 1);
    fs.writeFileSync(externalPath, '// TODO P2 external change @renamed\n');
    await expectCount('owner:renamed', 1);
    assert.equal((await query('owner:outside')).count, 0);
    fs.unlinkSync(externalPath);
    await expectCount('owner:renamed', 0);
    const md = vscode.Uri.file(path.join(root, 'notes.md'));
    const original = '- [ ] task\n// TODO P2 fix @tom\n';
    fs.writeFileSync(md.fsPath, original);
    const notes = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(md));
    async function apply(row, priority) {
        const actions = await vscode.commands.executeCommand(
            'vscode.executeCodeActionProvider',
            md,
            new vscode.Range(row, 0, row, 0),
            'refactor.rewrite.todoTree'
        );
        const action = actions.find(
            (item) => item.edit && item.title.startsWith('Todo Tree') && item.title.includes(priority)
        );
        assert(action, JSON.stringify(actions.map((a) => a.title)));
        assert(await vscode.workspace.applyEdit(action.edit));
    }
    await apply(0, '');
    await apply(1, 'P0');
    assert.equal(notes.document.getText().replaceAll('\r', ''), '- [x] task\n// TODO P0 fix @tom\n');
    assert.equal(fs.readFileSync(md.fsPath, 'utf8'), original);
    assert.equal(notes.document.isDirty, true);
    await vscode.commands.executeCommand('undo');
    assert.match(notes.document.getText(), /TODO P2/);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    const literalUri = vscode.Uri.file(path.join(root, 'literal.ts'));
    const literalSource = [
        'const text = `start',
        '// TODO P2 literal',
        '`;',
        'const sample = "// TODO P2 literal";',
        '[x] = values;',
        'TODO?.run();',
        '/* TODO one */ run(); // TODO two',
        '// TODO P2 real',
    ].join('\n');
    fs.writeFileSync(literalUri.fsPath, literalSource);
    const literal = await vscode.workspace.openTextDocument(literalUri);
    await vscode.window.showTextDocument(literal);
    const actionsAt = async (row) =>
        (
            await vscode.commands.executeCommand(
                'vscode.executeCodeActionProvider',
                literalUri,
                new vscode.Range(row, 0, row, 0),
                'refactor.rewrite.todoTree'
            )
        ).filter((a) => a.edit && a.kind?.value === 'refactor.rewrite.todoTree');
    for (const row of [1, 3, 4, 5, 6])
        assert.equal((await actionsAt(row)).length, 0, 'ambiguous edit on line ' + (row + 1));
    const real = (await actionsAt(7)).find((a) => a.title.includes('P1'));
    assert(real);
    assert(await vscode.workspace.applyEdit(real.edit));
    assert.match(literal.getText(), /P1 real/);
    assert.equal(fs.readFileSync(literalUri.fsPath, 'utf8'), literalSource);
    await vscode.commands.executeCommand('undo');
    assert.equal(literal.getText().replaceAll('\r', ''), literalSource);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    const scanner = vscode.workspace.getConfiguration('todo-tree.scanner');
    const config = (section, key, value) =>
        vscode.workspace
            .getConfiguration('todo-tree.' + section)
            .update(key, value, vscode.ConfigurationTarget.Workspace);
    fs.writeFileSync(file.fsPath, 'const sample=1;\n// FIXME P3 working @lin\n');
    const codeEditor = await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(file));
    await settle(500);
    await codeEditor.edit((e) => e.insert(new vscode.Position(0, 0), '// TODO P2 @buffer\n'));
    await run('scanStagedFilesOnly');
    await config('scanner', 'maxFileSize', 1500000);
    await settle(1200);
    const stillStaged = await query('owner:alice priority:P0 -path:vendor');
    assert.equal(stillStaged.scope, 'staged');
    assert.equal(stillStaged.count, 1, 'scanner settings retain the index, independent of parent folder');
    assert.equal((await query('owner:buffer')).count, 0);
    await run('refresh');
    await run('openDashboard');
    await settle(300);
    await config('tree', 'scanMode', 'current file');
    await settle(900);
    await expectCount('owner:buffer priority:P2', 1);
    await expectCount('owner:lin priority:P3', 1);
    await config('tree', 'scanMode', 'workspace');
    await settle(500);
    await vscode.window.showTextDocument(codeEditor.document);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    await run('refresh');
    await expectCount('owner:lin', 1);
    for (const [section, key, bad] of [
        ['regex', 'subTagRegex', '['],
        ['general', 'tagGroups', { BAD: 'TODO' }],
    ]) {
        await config(section, key, bad);
        await settle(300);
        const failure = await run('scanStagedFilesOnly');
        assert.ok(failure?.error?.includes(key), JSON.stringify(failure));
        const after = await query('owner:lin');
        assert.equal(after.busy, false);
        assert.equal(after.scope, 'workspace');
        assert.equal(after.count, 1);
        await config(section, key, undefined);
        await settle(400);
        assert.equal((await run('scanStagedFilesOnly'))?.scope, 'staged');
        assert.equal((await query('owner:alice')).count, 1);
        await run('refresh');
    }
    const multi = path.join(root, 'multi.ts');
    const source = 'calc(); /* TODO P3 @one */ work(); // FIXME P0 @two\n';
    fs.writeFileSync(multi, source);
    const verifyMultiple = async () => {
        const result = await query('path:multi.ts -path:vendor');
        assert.equal(result.count, 2, JSON.stringify(result));
        assert.deepEqual(
            result.rows.map(({ line, column, owner }) => [line, column, owner]).sort((a, b) => a[1] - b[1]),
            [
                [1, source.indexOf('/*') + 1, 'one'],
                [1, source.indexOf('//') + 1, 'two'],
            ]
        );
        assert.equal((await query('owner:two is:urgent -path:vendor')).count, 1);
        assert.equal((await query('owner:one is:urgent')).count, 0);
        assert.equal((await query('text:calc')).count, 0);
        assert.equal((await query('text:work()')).count, 0);
    };
    await scanner.update('engine', 'ripgrep', vscode.ConfigurationTarget.Workspace);
    fs.writeFileSync(path.join(root, 'fallback.ts'), 'const name = "中文🎯"; // TODO P1 @fallback\n');
    const checks = path.join(root, 'checks.md');
    fs.writeFileSync(checks, '* [X] // TODO P0 done @qa\n1) [ ] verify @qa\n+ [x] done @qa\n');
    const verifyCheckboxes = async () => {
        const result = await query('owner:qa');
        assert.equal(result.count, 3, JSON.stringify(result));
        assert.equal((await query('owner:qa is:done')).count, 2);
        assert.equal((await query('owner:qa is:urgent')).count, 0);
    };
    const rg = await run('refresh');
    assert.equal(rg?.scope, 'workspace', JSON.stringify(rg));
    assert.equal((await query('owner:fallback')).count, 1, 'VS Code ripgrep path');
    await verifyCheckboxes();
    await verifyMultiple();
    await scanner.update('engine', 'rust', vscode.ConfigurationTarget.Workspace);
    const rust = await run('refresh');
    assert.equal(rust?.scope, 'workspace', JSON.stringify(rust));
    assert.equal((await query('owner:fallback')).count, 1);
    await verifyCheckboxes();
    await verifyMultiple();
    execFileSync('git', ['-c', 'core.autocrlf=false', 'add', 'checks.md', 'multi.ts'], {
        cwd: root,
        windowsHide: true,
    });
    await run('scanStagedFilesOnly');
    await verifyCheckboxes();
    await verifyMultiple();
    await run('refresh');
    const doc = await vscode.workspace.openTextDocument(checks);
    await vscode.workspace.openTextDocument(multi);
    const qa = await vscode.window.showTextDocument(doc);
    await qa.edit((e) => e.insert(new vscode.Position(0, 0), '\n'));
    await run('refresh');
    await verifyCheckboxes();
    await verifyMultiple();
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    const ignored = path.join(root, 'generated.ts');
    fs.writeFileSync(path.join(root, '.gitignore'), 'generated.ts\n');
    fs.writeFileSync(ignored, '// TODO P2 @generated\n');
    await run('refresh');
    assert.equal((await query('owner:generated')).count, 0);
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(ignored));
    await expectCount('owner:generated', 1);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await expectCount('owner:generated', 0);
    fs.writeFileSync(path.join(root, '..', 'passed'), vscode.version);
};
