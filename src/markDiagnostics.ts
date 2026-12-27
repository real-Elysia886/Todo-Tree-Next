import * as path from 'node:path';
import * as vscode from 'vscode';
import { locateVisible, workspaceRoot } from '../core/markLocation';
import { readQueue } from '../core/markReader';

// Review and authorization stay in the independent workbench. Diagnostics never change the mark store.
export function registerMarkDiagnostics(log?: { appendLine(message: string): void }): vscode.Disposable[] {
    const collection = vscode.languages.createDiagnosticCollection('todo-tree-review');
    let timer: NodeJS.Timeout | undefined;
    const refresh = () => {
        clearTimeout(timer);
        collection.clear();
        if (!vscode.workspace.isTrusted) return 0;
        let count = 0;
        const documents = new Set(vscode.window.visibleTextEditors.map((editor) => editor.document));
        for (const document of documents) {
            const uri = document.uri;
            if (uri.scheme !== 'file' || document.isDirty) continue;
            const folder = vscode.workspace.getWorkspaceFolder(uri);
            if (!folder) continue;
            try {
                const root = workspaceRoot(folder.uri.fsPath);
                const file = path.relative(folder.uri.fsPath, uri.fsPath).split(path.sep).join('/');
                const queue = readQueue(root, file);
                if (!queue.length) continue;
                const positions = locateVisible(
                    root,
                    file,
                    queue.map((m) => m.anchor),
                    document.getText()
                );
                const items: vscode.Diagnostic[] = [];
                positions.forEach(({ range }, index) => {
                    if (!range) return;
                    const m = queue[index];
                    const d = new vscode.Diagnostic(
                        new vscode.Range(range.line - 1, range.column - 1, range.endLine - 1, range.endColumn - 1),
                        '[' + m.kind + ' · ' + m.status + '] ' + m.reason + '\n' + m.verification,
                        vscode.DiagnosticSeverity.Information
                    );
                    d.source = 'Todo Tree · Agent';
                    d.code = m.id;
                    items.push(d);
                });
                count += items.length;
                collection.set(uri, items);
            } catch (error) {
                log?.appendLine(
                    'Agent review marks unavailable: ' + (error instanceof Error ? error.message : String(error))
                );
            }
        }
        return count;
    };
    const schedule = () => {
        clearTimeout(timer);
        timer = setTimeout(refresh, 200);
    };
    schedule();
    return [
        collection,
        new vscode.Disposable(() => clearTimeout(timer)),
        vscode.commands.registerCommand('todo-tree.refreshAgentMarks', refresh),
        vscode.window.onDidChangeVisibleTextEditors(schedule),
        vscode.window.onDidChangeWindowState((state) => {
            if (state.focused) schedule();
        }),
        vscode.workspace.onDidChangeWorkspaceFolders(schedule),
        vscode.workspace.onDidGrantWorkspaceTrust(schedule),
        vscode.workspace.onDidSaveTextDocument(schedule),
        vscode.workspace.onDidChangeTextDocument(({ document }) => {
            if (document.isDirty) collection.delete(document.uri);
            else schedule();
        }),
    ];
}
