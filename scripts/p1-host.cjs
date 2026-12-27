// Loaded by a separate VS Code extension host with an isolated profile and fictional TypeScript inputs.
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { setTimeout: wait } = require('node:timers/promises');

exports.run = async function () {
  const output = process.env.TT_RECHECK_RESULT;
  const root = fs.realpathSync(vscode.workspace.workspaceFolders[0].uri.fsPath);
  assert.equal(path.basename(root), 'editor');
  assert.ok(path.basename(path.dirname(root)).startsWith('ttn-recheck-'));
  assert.ok(output && path.relative(path.dirname(root), output) === 'host.json', 'Unexpected output path');
  const ext = vscode.extensions.getExtension('real-Elysia886.elysia-todo-tree');
  assert.ok(ext);
  await ext.activate();
  const run = (cmd, arg) => vscode.commands.executeCommand('todo-tree.' + cmd, arg);
  const counts = async () => {
    const result = [];
    for (const [cmd, scope] of [
      ['refresh', 'workspace'],
      ['scanChangedFilesOnly', 'changed'],
      ['scanStagedFilesOnly', 'staged'],
    ]) {
      await run(cmd);
      const response = await run('queryTasks', { query: 'owner:target' });
      assert.equal(response.scope, scope);
      assert.equal(response.busy, false);
      result.push(response.count);
    }
    return result;
  };
  await wait(1400);
  await run('refresh');
  const uri = vscode.Uri.file(path.join(root, 'case.ts'));
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc);
  await wait(650);
  const edits = [];
  for (let i = 0; i < 4; i++) {
    let actions;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        actions = await vscode.commands.executeCommand(
          'vscode.executeCodeActionProvider',
          uri,
          new vscode.Range(i, 0, i, 0),
          'refactor.rewrite.todoTree',
        );
        if (actions) break;
      } catch (e) {
        if (attempt === 2) throw e;
      }
      await wait(350);
    }
    assert.ok(Array.isArray(actions), 'No response from the code action provider');
    edits.push(
      actions.filter(
        (a) =>
          a.edit && (a.kind?.value === 'refactor.rewrite.todoTree' || a.title.startsWith('Todo Tree · ')),
      ).length,
    );
  }
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  const before = await counts();
  await vscode.workspace
    .getConfiguration('todo-tree.filtering')
    .update('includeGlobs', ['src/**'], vscode.ConfigurationTarget.Workspace);
  await wait(1750);
  const after = await counts();
  fs.writeFileSync(output, JSON.stringify({ edits, before, after }), { flag: 'wx' });
};
