import * as vscode from 'vscode';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { todayUtc } from '../core/tasks';
import * as config from './config';
import * as utils from './utils';
import { copyChecklist, Entry, entryFor, Inbox, PAGE_SIZE, readView, Snapshot, TrendPoint, View } from './inbox';
import type { ScanSession } from './searchResults';
import { collectTrend } from './trend';

interface Actions {
    rebuild(): void;
    clearTreeFilter(): void;
    applyFilter(value: string): void;
    scanChangedFiles(): void;
    scanStagedFiles(): void;
}

let active: Dashboard | undefined;

export function show(context: vscode.ExtensionContext, session: ScanSession, actions: Actions) {
    if (active) {
        active.reveal();
        return;
    }
    active = new Dashboard(context, session, actions);
}

export function refresh() {
    active?.invalidate();
}

export function renderShell(template: string, script: string, css: string, source: string, language: string) {
    const nonce = randomBytes(16).toString('hex');
    return template
        .replaceAll('{{nonce}}', nonce)
        .replace('{{script}}', () => script)
        .replace('{{css}}', () => css)
        .replace('{{source}}', () => source)
        .replace('{{lang}}', language.startsWith('zh') ? 'zh-CN' : 'en');
}

function entries(session: ScanSession) {
    return Array.from(session.index.values(), (match) =>
        entryFor(
            match,
            vscode.workspace.asRelativePath(match.uri, false).replaceAll('\\', '/'),
            (text) => utils.extractTag(text).tag
        )
    );
}

async function reveal(entry: Entry) {
    const { uri, line, column } = entry.source;
    const doc = await vscode.workspace.openTextDocument(entry.source.staged?.uri ?? uri);
    const position = doc.validatePosition(new vscode.Position(line - 1, column - 1));
    await vscode.window.showTextDocument(doc, {
        selection: new vscode.Range(position, position),
        preview: true,
        viewColumn: vscode.ViewColumn.Beside,
    });
}

/** Read-only automation endpoint. Does not refresh or mutate the user's current view. */
export function queryTasks(session: ScanSession, input: unknown = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid task query');
    const view = readView({ query: '', order: 'priority', page: 0, ...input });
    if (!view) throw new Error('Invalid task query');
    const inbox = new Inbox(entries(session));
    const result = inbox.select(view, config.showFilterCaseSensitive());
    return {
        scope: session.scope,
        busy: session.busy,
        stats: inbox.stats,
        count: result.matches.length,
        page: result.page,
        pageSize: PAGE_SIZE,
        rows: result.rows,
    };
}

export async function findTask(session: ScanSession) {
    const pick = await vscode.window.showQuickPick(
        entries(session).map((item) => ({
            label: item.label,
            description: item.file + ':' + item.source.line,
            item,
        })),
        {
            matchOnDescription: true,
            placeHolder: vscode.env.language.startsWith('zh') ? '按内容或路径查找任务' : 'Find a task by text or path',
        }
    );
    if (pick) await reveal(pick.item);
}

class Dashboard {
    private readonly panel: vscode.WebviewPanel;
    private readonly abort = new AbortController();
    private inbox?: Inbox;
    private revision = 0;
    private view: View;
    private visible: Entry[] = [];
    private matches: Entry[] = [];
    private pins: string[];
    private trend: TrendPoint[] = [];
    private ready = false;
    private timer?: NodeJS.Timeout;

    constructor(
        private context: vscode.ExtensionContext,
        private session: ScanSession,
        private actions: Actions
    ) {
        this.view = { query: context.workspaceState.get('currentFilter', ''), page: 0, order: 'priority' };
        this.pins = context.workspaceState.get<string[]>('inbox.pins', []);
        const media = vscode.Uri.joinPath(context.extensionUri, 'webview');
        const dist = vscode.Uri.joinPath(context.extensionUri, 'dist');
        this.panel = vscode.window.createWebviewPanel('todoTreeDashboard', 'Todo Tree Next', vscode.ViewColumn.One, {
            enableScripts: true,
            localResourceRoots: [media, dist],
        });
        context.subscriptions.push(this.panel);
        const webview = this.panel.webview;
        this.panel.onDidDispose(() => {
            this.abort.abort();
            clearTimeout(this.timer);
            active = undefined;
        });
        webview.onDidReceiveMessage((msg: unknown) =>
            this.receive(msg).catch((error) => vscode.window.showErrorMessage('Todo Tree: ' + String(error)))
        );
        webview.html = renderShell(
            readFileSync(vscode.Uri.joinPath(media, 'dashboard.html').fsPath, 'utf8'),
            webview.asWebviewUri(vscode.Uri.joinPath(dist, 'dashboard.js')).toString(),
            webview.asWebviewUri(vscode.Uri.joinPath(media, 'dashboard.css')).toString(),
            webview.cspSource,
            vscode.env.language
        );
        const root = vscode.workspace.workspaceFolders?.[0]?.uri;
        if (root?.scheme === 'file' && vscode.workspace.isTrusted) {
            void collectTrend(root.fsPath, config.tags(), this.abort.signal)
                .then((points) => {
                    this.trend = points;
                    this.send();
                })
                .catch(() => {
                    /* History is optional for a non-Git workspace. */
                });
        }
    }

    reveal() {
        this.panel.reveal();
        this.send();
    }

    invalidate() {
        this.inbox = undefined;
        this.visible = [];
        this.matches = [];
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.send(), 60);
    }

    private send() {
        if (!this.ready || this.abort.signal.aborted) return;
        if (!this.inbox || this.inbox.today !== todayUtc()) this.inbox = new Inbox(entries(this.session));
        const result = this.inbox.select(this.view, config.showFilterCaseSensitive());
        this.matches = result.matches;
        this.visible = result.visible;
        this.view.page = result.page;
        const scanner = vscode.workspace.getConfiguration('todo-tree.scanner');
        const state: Snapshot = {
            ...this.view,
            revision: ++this.revision,
            scope: this.session.scope,
            busy: this.session.busy,
            elapsedMs: this.session.elapsedMs,
            stats: this.inbox.stats,
            rows: result.rows,
            count: result.matches.length,
            pageSize: PAGE_SIZE,
            workspace: vscode.workspace.name || 'Todo Tree',
            engine: scanner.get('engine', 'auto'),
            mode: config.scanMode(),
            maxFileSize: scanner.get('maxFileSize', 1048576),
            pins: this.pins,
            trend: this.trend,
            treeFilter: this.context.workspaceState.get('currentFilter', ''),
        };
        void this.panel.webview.postMessage(state);
    }

    private async receive(input: unknown) {
        if (!input || typeof input !== 'object') return;
        const { command, value, revision } = input as Record<string, unknown>;
        switch (command) {
            case 'ready':
                this.ready = true;
                this.view = readView(value) ?? this.view;
                break;
            case 'view': {
                const view = readView(value);
                if (!view) return;
                this.view = view;
                break;
            }
            case 'open':
                if (
                    revision === this.revision &&
                    typeof value === 'number' &&
                    Number.isSafeInteger(value) &&
                    this.visible[value]
                )
                    await reveal(this.visible[value]);
                return;
            case 'pin': {
                const query = this.view.query.trim();
                if (!query) return;
                this.pins = this.pins.includes(query)
                    ? this.pins.filter((q) => q !== query)
                    : [query, ...this.pins].slice(0, 10);
                await this.context.workspaceState.update('inbox.pins', this.pins);
                break;
            }
            case 'copy': {
                if (revision !== this.revision || !this.matches.length) return;
                await vscode.env.clipboard.writeText(copyChecklist(this.matches));
                vscode.window.setStatusBarMessage('$(check) Todo Tree · ' + this.matches.length, 2500);
                return;
            }
            case 'apply':
                if (this.view.query) this.actions.applyFilter(this.view.query);
                else this.actions.clearTreeFilter();
                return;
            case 'refresh':
                return this.actions.rebuild();
            case 'changed':
                return this.actions.scanChangedFiles();
            case 'staged':
                return this.actions.scanStagedFiles();
            case 'review':
                await vscode.commands.executeCommand('todo-tree.reviewStaged');
                return;
            case 'stop':
                await vscode.commands.executeCommand('todo-tree.stopScan');
                return;
            case 'engine':
                if (typeof value !== 'string' || !['auto', 'rust', 'ripgrep'].includes(value)) return;
                await vscode.workspace
                    .getConfiguration('todo-tree.scanner')
                    .update('engine', value, vscode.ConfigurationTarget.Workspace);
                return;
            case 'mode':
                if (
                    typeof value !== 'string' ||
                    !['workspace', 'workspace only', 'open files', 'current file'].includes(value)
                )
                    return;
                await vscode.workspace
                    .getConfiguration('todo-tree.tree')
                    .update('scanMode', value, vscode.ConfigurationTarget.Workspace);
                return;
            case 'size':
                if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1 || value > 2147483647)
                    return;
                await vscode.workspace
                    .getConfiguration('todo-tree.scanner')
                    .update('maxFileSize', value, vscode.ConfigurationTarget.Workspace);
                return;
            default:
                return;
        }
        this.send();
    }
}
