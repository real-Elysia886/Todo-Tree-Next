import jsTokens from 'js-tokens';
import { markdownCheckbox } from '../core/pattern';
import * as vscode from 'vscode';
import * as utils from './utils';
import * as config from './config';
import { editableTask, lineEdits } from './taskEdits';

const kind = vscode.CodeActionKind.RefactorRewrite.append('todoTree');

// Line matching cannot distinguish a comment from the contents of a multiline
// template, JSX or string literal. Tokenize only requested JS/TS edit candidates.
function commentAt(document: vscode.TextDocument, row: number, column: number) {
    if (!/^(?:java|type)script(?:react)?$/.test(document.languageId)) return true;
    const position = new vscode.Position(row, column);
    const target = document.offsetAt(position);
    // Bound synchronous work in the extension host. Search still shows large files.
    if (target > 1024 * 1024) return false;
    const prefix = document.getText(new vscode.Range(0, 0, row, column + 1));
    let offset = 0;
    for (const token of jsTokens(prefix, { jsx: document.languageId.endsWith('react') })) {
        offset += token.value.length;
        if (offset > target) return token.type === 'SingleLineComment' || token.type === 'MultiLineComment';
    }
    return false;
}

export function registerTaskActions(included: (uri: vscode.Uri) => boolean) {
    const zh = vscode.env.language.startsWith('zh');
    return vscode.languages.registerCodeActionsProvider(
        [{ scheme: 'file' }, { scheme: 'untitled' }],
        {
            provideCodeActions(document, range, context) {
                if (context.only && !context.only.contains(kind)) return [];
                if (!range.isSingleLine || config.regex().multiLine || !included(document.uri)) return [];
                const row = range.start.line;
                const line = document.lineAt(row).text;
                const checkbox = markdownCheckbox.exec(line);
                let tag: string, start: number;
                if (checkbox && config.tags().some((t) => t.toLowerCase() === checkbox[1].toLowerCase())) {
                    tag = checkbox[1];
                    start = checkbox[0].length - tag.length;
                } else {
                    const hits = line.matchAll(utils.getRegexForEditorSearch(true));
                    const hit = hits.next().value;
                    if (!hit || !hits.next().done) return [];
                    const match = utils.extractTag(hit[0]);
                    if (match.tagOffset === undefined || !config.tags().includes(match.tag)) return [];
                    tag = match.tag;
                    start = hit.index + match.tagOffset;
                }
                if (!editableTask(line, start, tag, document.languageId) || !commentAt(document, row, start)) return [];
                return lineEdits(line, start, tag).map((change) => {
                    const title =
                        change.kind === 'priority'
                            ? (zh ? '设置优先级为 ' : 'Set priority to ') + change.priority
                            : change.kind === 'complete'
                              ? zh
                                  ? '标记任务为已完成'
                                  : 'Mark task as done'
                              : zh
                                ? '重新打开任务'
                                : 'Reopen task';
                    const action = new vscode.CodeAction('Todo Tree · ' + title, kind);
                    action.edit = new vscode.WorkspaceEdit();
                    action.edit.replace(
                        document.uri,
                        new vscode.Range(row, change.start, row, change.end),
                        change.replacement
                    );
                    return action;
                });
            },
        },
        { providedCodeActionKinds: [kind] }
    );
}
