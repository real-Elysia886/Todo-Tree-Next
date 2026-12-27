import * as path from 'node:path';
import * as vscode from 'vscode';
import { Worker } from 'node:worker_threads';
import type { DiagnosticPage, VisibleSource } from './markWorker';

export function registerMarkDiagnostics(log?: { appendLine(message: string): void }): vscode.Disposable[] {
    const collection = vscode.languages.createDiagnosticCollection('todo-tree-review');
    let timer: NodeJS.Timeout | undefined,
        worker: Worker | undefined,
        generation = 0;
    function invalidate() {
        generation++;
        clearTimeout(timer);
        if (worker) void worker.terminate();
        worker = undefined;
    }
    const refresh = async () => {
        invalidate();
        const ticket = generation;
        collection.clear();
        if (!vscode.workspace.isTrusted) return 0;
        const sources: VisibleSource[] = [],
            documents: Array<{ document: vscode.TextDocument; version: number }> = [];
        for (const document of new Set(vscode.window.visibleTextEditors.map((editor) => editor.document))) {
            const { uri, version } = document;
            if (uri.scheme !== 'file' || document.isDirty || document.isClosed || document.lineCount > 100000) continue;
            const folder = vscode.workspace.getWorkspaceFolder(uri);
            if (!folder || document.offsetAt(document.lineAt(document.lineCount - 1).range.end) > 2 * 1024 * 1024)
                continue;
            const root = folder.uri.fsPath;
            sources.push({
                root,
                file: path.relative(root, uri.fsPath).split(path.sep).join('/'),
                text: document.getText(),
            });
            documents.push({ document, version });
        }
        if (!sources.length) return 0;
        let count = 0;
        try {
            const pages = await new Promise<DiagnosticPage[]>((resolve, reject) => {
                const job = (worker = new Worker(path.join(__dirname, 'markWorker.js'), { workerData: sources }));
                job.once('message', resolve);
                job.once('error', reject);
                job.once('exit', (code) => {
                    if (worker === job) worker = undefined;
                    if (ticket === generation)
                        reject(new Error('Diagnostic worker exited before returning results (' + code + ')'));
                    else resolve([]);
                });
            });
            if (ticket !== generation || !vscode.workspace.isTrusted) return 0;
            pages.forEach(({ findings, error }, i) => {
                const { document, version } = documents[i];
                if (error) log?.appendLine('Agent marks unavailable: ' + error);
                if (
                    document.isDirty ||
                    document.isClosed ||
                    version !== document.version ||
                    !vscode.window.visibleTextEditors.some((e) => e.document === document)
                )
                    return;
                const items = findings.map(({ id, range, message }) => {
                    const d = new vscode.Diagnostic(
                        new vscode.Range(range.line - 1, range.column - 1, range.endLine - 1, range.endColumn - 1),
                        message,
                        vscode.DiagnosticSeverity.Information
                    );
                    d.source = 'Todo Tree · Agent';
                    d.code = id;
                    return d;
                });
                count += items.length;
                collection.set(document.uri, items);
            });
        } catch (e) {
            log?.appendLine('Agent diagnostics unavailable: ' + String(e));
        }
        return count;
    };
    const schedule = () => {
        invalidate();
        collection.clear();
        timer = setTimeout(() => void refresh(), 200);
    };
    schedule();
    return [
        collection,
        new vscode.Disposable(invalidate),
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
