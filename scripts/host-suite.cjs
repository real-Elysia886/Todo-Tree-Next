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
    const marks = () => vscode.languages.getDiagnostics(file).filter(d => d.source === 'Todo Tree · Agent');
    assert.equal(marks()[0].range.start.line,1,'relocate on disk');
    assert.match(marks()[0].message,/Replay the test/);
    assert.doesNotMatch(marks()[0].message,/private-id/);
    await editor.edit((edit) => edit.insert(new vscode.Position(1, 0), '// TODO! dirty @editor\n'));
    assert.equal(await run('refreshAgentMarks'), 0, 'avoid stale diagnostics in dirty documents');
    assert.equal(marks().length,0);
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
    const scanner = vscode.workspace.getConfiguration('todo-tree.scanner');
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
    await scanner.update('engine', 'rust', vscode.ConfigurationTarget.Workspace);
    const rust = await run('refresh');
    assert.equal(rust?.scope, 'workspace', JSON.stringify(rust));
    assert.equal((await query('owner:fallback')).count, 1);
    await verifyCheckboxes();
    execFileSync('git', ['-c', 'core.autocrlf=false', 'add', 'checks.md'], { cwd: root, windowsHide: true });
    await run('scanStagedFilesOnly');
    await verifyCheckboxes();
    await run('refresh');
    const doc = await vscode.workspace.openTextDocument(checks);
    const qa = await vscode.window.showTextDocument(doc);
    await qa.edit((e) => e.insert(new vscode.Position(0, 0), '\n'));
    await run('refresh');
    await verifyCheckboxes();
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    fs.writeFileSync(path.join(root, '..', 'passed'), vscode.version);
};
