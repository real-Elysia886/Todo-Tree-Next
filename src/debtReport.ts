import { showReport } from './reportPreview';
import * as vscode from 'vscode';
import { generateReport, getDefaultBaseBranch, formatJson, formatMarkdown, stagedReport } from '../core/review';
import { evaluate, checklist } from '../core/policy';

async function review(staged: boolean) {
    const zh = vscode.env.language.startsWith('zh');
    if (!vscode.workspace.isTrusted) {
        vscode.window.showWarningMessage(
            zh ? '请先信任工作区再执行 Git 审查。' : 'Git review requires a trusted workspace.'
        );
        return;
    }
    const folders = vscode.workspace.workspaceFolders?.filter((folder) => folder.uri.scheme === 'file');
    if (!folders?.length) {
        vscode.window.showWarningMessage(zh ? '请打开本地 Git 工作区。' : 'Open a local Git workspace first.');
        return;
    }
    const root = (folders.length === 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick())?.uri;
    if (!root) return;
    const tags = vscode.workspace
        .getConfiguration('todo-tree.general', root)
        .get<string[]>('tags', ['TODO', 'FIXME', 'BUG']);
    const sensitive = vscode.workspace
        .getConfiguration('todo-tree.regex', root)
        .get<boolean>('regexCaseSensitive', true);
    let language = 'markdown';
    let content: string;
    if (staged) {
        const report = await stagedReport(root.fsPath, tags, sensitive);
        const settings = vscode.workspace.getConfiguration('todo-tree.review', root);
        const result = evaluate(report, settings.get<string>('query'), settings.get<number>('max'));
        content = checklist(result) + '\n' + formatMarkdown(report);
    } else {
        const input = await vscode.window.showInputBox({
            prompt: zh ? '输入用于比较的基准分支' : 'Base branch to compare against',
            value: await getDefaultBaseBranch(root.fsPath),
        });
        if (!input) return;
        const report = await generateReport(root.fsPath, input, tags, sensitive);
        const format = await vscode.window.showQuickPick(['Markdown', 'JSON'], {
            placeHolder: zh ? '报告格式' : 'Export format',
        });
        if (!format) return;
        language = format.toLowerCase();
        content = format === 'JSON' ? formatJson(report) : formatMarkdown(report);
    }
    const name = staged ? 'todo-staged-review.md' : language === 'json' ? 'todo-branch.json' : 'todo-branch.md';
    await showReport(name, content);
    return content;
}

export function registerCommand(context: vscode.ExtensionContext) {
    for (const [id, staged] of [
        ['todo-tree.reviewStaged', true],
        ['todo-tree.exportDebtReport', false],
    ] as const) {
        context.subscriptions.push(
            vscode.commands.registerCommand(id, () =>
                review(staged).catch((error: unknown) => {
                    vscode.window.showErrorMessage('Todo Tree: ' + String(error));
                })
            )
        );
    }
}
