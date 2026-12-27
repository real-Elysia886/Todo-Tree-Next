import { randomUUID } from 'node:crypto';
import * as vscode from 'vscode';

// Generated reports contain task text. A dedicated URI scheme keeps them out of the open-file index.
const scheme = 'todo-tree-report';
const reports = new Map<string, string>();

export function registerReportPreviews(context: vscode.ExtensionContext) {
    context.subscriptions.push(
        vscode.workspace.registerTextDocumentContentProvider(scheme, {
            provideTextDocumentContent(uri) {
                const text = reports.get(uri.toString());
                if (text === undefined) throw new Error('Todo Tree: regenerate this report to view it again.');
                return text;
            },
        }),
        vscode.workspace.onDidCloseTextDocument(({ uri }) => {
            if (uri.scheme === scheme) reports.delete(uri.toString());
        }),
        { dispose: () => reports.clear() }
    );
}

export async function showReport(name: string, text: string) {
    const uri = vscode.Uri.from({ scheme, path: '/' + name, query: randomUUID() });
    const key = uri.toString();
    reports.set(key, text);
    try {
        const doc = await vscode.workspace.openTextDocument(uri);
        await vscode.window.showTextDocument(doc, { preview: true });
    } catch (error) {
        reports.delete(key);
        throw error;
    }
}
