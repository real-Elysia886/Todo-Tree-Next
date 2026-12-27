import { markdownCheckbox } from '../core/pattern';
import * as vscode from 'vscode';
import * as utils from './utils';
import * as config from './config';
import { lineEdits } from './taskEdits';

const kind = vscode.CodeActionKind.RefactorRewrite.append('todoTree');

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
