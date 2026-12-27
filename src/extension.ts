import { markdownCheckbox } from '../core/pattern';
import { registerReportPreviews } from './reportPreview';
import * as vscode from 'vscode';
import { registerTaskActions } from './taskActions';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import * as child_process from 'child_process';

import * as ripgrep from './ripgrep';
import * as scannerClient from './scannerClient';
import * as tree from './tree';
import * as colours from './colours';
import * as icons from './icons';
import * as highlights from './highlights';
import * as config from './config';
import * as utils from './utils';
import * as attributes from './attributes';
import { ScanSession, ResultIndex, SearchResult, Scope } from './searchResults';
import { scanBuffer } from './bufferScanner';
import * as dashboard from './dashboard';
import * as statusBar from './statusBar';
import * as exportManager from './exportManager';
import * as commands from './commands';
import * as fileWatcher from './fileWatcher';
import * as gitScanner from './gitScanner';
import * as navigationCommands from './navigationCommands';
import * as configMigrator from './configMigrator';
import * as scopeManager from './scopeManager';
import * as debtReport from './debtReport';
import * as agentInterface from './agentInterface';
import * as storagePath from './storagePath';
import * as constants from './constants';
import * as globUtils from './globUtils';

let currentFilter: string | undefined;
let interrupted = false;
let selectedDocument: string | undefined;
let refreshTimeout: NodeJS.Timeout;
let rescanTimer: NodeJS.Timeout;
let hideTimeout: NodeJS.Timeout;
let autoGitRefreshTimer: NodeJS.Timeout;
let periodicRefreshTimer: NodeJS.Timeout;
const lastGitHead: Record<string, string> = {};
let provider: tree.TreeNodeProvider;

const SCAN_MODE_WORKSPACE_AND_OPEN_FILES = constants.SCAN_MODE_WORKSPACE_AND_OPEN_FILES;
const SCAN_MODE_OPEN_FILES = constants.SCAN_MODE_OPEN_FILES;
const SCAN_MODE_CURRENT_FILE = constants.SCAN_MODE_CURRENT_FILE;
const SCAN_MODE_WORKSPACE_ONLY = constants.SCAN_MODE_WORKSPACE_ONLY;

export function activate(context: vscode.ExtensionContext): void {
    let outputChannel: vscode.OutputChannel | undefined;

    function settingLocation(setting: string) {
        const current = vscode.workspace.getConfiguration('todo-tree').inspect(setting);
        if (current && current.workspaceFolderValue !== undefined) {
            return vscode.ConfigurationTarget.WorkspaceFolder;
        } else if (current && current.workspaceValue !== undefined) {
            return vscode.ConfigurationTarget.Workspace;
        }
        return vscode.ConfigurationTarget.Global;
    }

    function debug(text: string) {
        if (outputChannel) {
            const now = new Date();
            outputChannel.appendLine(
                now.toLocaleTimeString('en', { hour12: false }) +
                    '.' +
                    String(now.getMilliseconds()).padStart(3, '0') +
                    ' ' +
                    text
            );
        }
    }

    let buildCounter = context.workspaceState.get<number>('buildCounter', 1);
    context.workspaceState.update('buildCounter', ++buildCounter);

    currentFilter = context.workspaceState.get<string>('currentFilter');

    config.init(context);
    highlights.init(context, debug);
    utils.init(config);
    attributes.init(config);

    provider = new tree.TreeNodeProvider(context, debug, setButtonsAndContext);
    const statusBarIndicator = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 0);

    const todoTreeView = vscode.window.createTreeView('todo-tree-view', { treeDataProvider: provider });

    const session = new ScanSession();
    let lastEditor = vscode.window.activeTextEditor?.document;
    // Closing a tab does not always unload its document. A retained language-service
    // buffer must stop overriding the disk scan unless another group still shows it.
    const closedTabs = new WeakSet<vscode.TextDocument>();
    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor((editor) => {
            if (editor && config.isValidScheme(editor.document.uri)) {
                lastEditor = editor.document;
                closedTabs.delete(editor.document);
            }
        })
    );
    context.subscriptions.push(gitScanner.registerIndexProvider(session), registerTaskActions(isIncluded));
    context.subscriptions.push({
        dispose: () => {
            session.cancel();
            clearTimeout(refreshTimeout);
            clearTimeout(rescanTimer);
            clearTimeout(hideTimeout);
            clearInterval(autoGitRefreshTimer);
            clearInterval(periodicRefreshTimer);
        },
    });

    context.subscriptions.push(provider);
    context.subscriptions.push(statusBarIndicator);
    context.subscriptions.push(todoTreeView);

    exportManager.registerContentProvider(context, provider);
    registerReportPreviews(context);

    function resetOutputChannel() {
        if (outputChannel) {
            outputChannel.dispose();
            outputChannel = undefined;
        }
        if (vscode.workspace.getConfiguration('todo-tree.general').get<boolean>('debug') === true) {
            outputChannel = vscode.window.createOutputChannel('Todo Tree');
            context.subscriptions.push(outputChannel);
        }
    }

    function refreshTree() {
        clearTimeout(refreshTimeout);
        refreshTimeout = setTimeout(function () {
            provider.refresh();
            setButtonsAndContext();
        }, 200);
    }

    function addResultsToTree() {
        if (session.index.containsMarkdown()) {
            checkForMarkdownUpgrade();
        }

        session.index.addToTree(provider);
        provider.filter(currentFilter);

        if (!interrupted && !session.busy) {
            updateInformation();
        }

        refreshTree();
        dashboard.refresh();
    }

    function updateInformation() {
        statusBar.updateInformation(provider, todoTreeView, statusBarIndicator);
    }

    function onStatusBarClicked() {
        statusBar.onStatusBarClicked(todoTreeView, settingLocation);
    }

    async function scanPath(
        filename: string,
        single: boolean,
        current: () => boolean,
        sourceRoot?: string
    ): Promise<SearchResult[]> {
        const root = sourceRoot ?? (single ? getRootForFile(filename) : filename);
        const options = getOptions(root);
        if (scannerClient.enabled(context, options)) {
            try {
                const matches = single
                    ? await scannerClient.scanFile(context, root, filename, options)
                    : await scannerClient.scanWorkspace(context, root, options);
                return matches.map((match) => ({ ...match, uri: vscode.Uri.file(match.fsPath) }));
            } catch (error) {
                if (!current()) return [];
                if (scannerClient.isRustRequired()) throw error;
                debug('Rust failed, retrying with ripgrep: ' + String(error));
            }
        } else if (scannerClient.isRustRequired()) {
            throw new Error(scannerClient.unavailableReason(context, options));
        }

        const matches = await ripgrep.search(root, single ? getOptions(filename) : options);
        function convert(match: ripgrep.Match): SearchResult {
            return {
                uri: vscode.Uri.file(match.fsPath),
                match: match.match,
                line: match.line,
                column: match.column,
                extraLines: match.extraLines?.map(convert),
            };
        }
        const rows: SearchResult[] = [];
        for (const match of matches) {
            const previous = rows.at(-1);
            const box = markdownCheckbox.exec(match.match);
            if (box && match.column > 1 && box[1].toLowerCase() === '[x]') continue;
            if (
                previous &&
                previous.uri.fsPath === vscode.Uri.file(match.fsPath).fsPath &&
                previous.line === match.line &&
                match.column > previous.column &&
                !previous.extraLines &&
                !box
            )
                previous.taskEnd = match.column - 1;
            rows.push(convert(match));
        }
        return rows;
    }

    function buildGlobsForRipgrep(
        includeGlobs: string[],
        excludeGlobs: string[],
        tempIncludeGlobs: string[],
        tempExcludeGlobs: string[],
        submoduleExcludeGlobs: string[]
    ) {
        return globUtils.buildGlobsForRipgrep(
            includeGlobs,
            excludeGlobs,
            tempIncludeGlobs,
            tempExcludeGlobs,
            submoduleExcludeGlobs,
            config.shouldUseBuiltInFileExcludes(),
            config.shouldUseBuiltInSearchExcludes(),
            config.shouldIgnoreGitSubmodules()
        );
    }

    function getOptions(filename?: string) {
        const c = vscode.workspace.getConfiguration('todo-tree');
        const localStoragePath = storagePath.getStoragePath(context);

        const tempIncludeGlobs = context.workspaceState.get<string[]>('includeGlobs') || [];
        const tempExcludeGlobs = context.workspaceState.get<string[]>('excludeGlobs') || [];
        const submoduleExcludeGlobs = context.workspaceState.get<string[]>('submoduleExcludeGlobs') || [];

        const options: ripgrep.SearchOptions = {
            regex: '"' + utils.getRegexSource() + '"',
            unquotedRegex: utils.getRegexSource(),
            rgPath: config.ripgrepPath(),
        };
        options.tags = config.tags();

        const globs =
            c.get('filtering.passGlobsToRipgrep') === true
                ? buildGlobsForRipgrep(
                      c.get<string[]>('filtering.includeGlobs', []),
                      c.get<string[]>('filtering.excludeGlobs', []),
                      tempIncludeGlobs,
                      tempExcludeGlobs,
                      submoduleExcludeGlobs
                  )
                : undefined;

        if (globs && globs.length > 0) {
            options.globs = globs;
        }
        if (filename) {
            options.filename = filename;
        }

        if (localStoragePath && !fs.existsSync(localStoragePath)) {
            debug('Attempting to create local storage folder ' + localStoragePath);
            fs.mkdirSync(localStoragePath, { recursive: true });
        }

        options.outputChannel = outputChannel;
        options.additional = c.get('ripgrep.ripgrepArgs', '');
        options.maxBuffer = c.get('ripgrep.ripgrepMaxBuffer');
        options.multiline = utils.getRegexSource().indexOf('\\n') > -1 || c.get('regex.enableMultiLine') === true;

        if (localStoragePath && fs.existsSync(localStoragePath) === true && c.get('ripgrep.usePatternFile') === true) {
            const patternFileName = crypto.randomBytes(6).readUIntLE(0, 6).toString(36) + '.txt';
            options.patternFilePath = path.join(localStoragePath, patternFileName);
        }

        if (c.get('filtering.includeHiddenFiles')) {
            options.additional += ' --hidden ';
            options.includeHiddenFiles = true;
        }
        if (c.get('regex.regexCaseSensitive') === false) {
            options.additional += ' -i ';
        }
        options.caseSensitive = c.get('regex.regexCaseSensitive') !== false;
        options.maxFileSize = vscode.workspace.getConfiguration('todo-tree.scanner').get('maxFileSize', 1024 * 1024);

        return options;
    }

    function searchWorkspaces(searchList: string[]) {
        const scanMode = config.scanMode();
        if (scanMode === SCAN_MODE_WORKSPACE_AND_OPEN_FILES || scanMode === SCAN_MODE_WORKSPACE_ONLY) {
            const includes = vscode.workspace
                .getConfiguration('todo-tree.filtering')
                .get<string[]>('includedWorkspaces', []);
            const excludes = vscode.workspace
                .getConfiguration('todo-tree.filtering')
                .get<string[]>('excludedWorkspaces', []);
            if (vscode.workspace.workspaceFolders) {
                vscode.workspace.workspaceFolders.map(function (folder) {
                    if (
                        folder.uri &&
                        folder.uri.scheme === 'file' &&
                        utils.isIncluded(folder.uri.fsPath, includes, excludes)
                    ) {
                        searchList.push(folder.uri.fsPath);
                    }
                });
            }
        }
    }

    function getRootFolders(): string[] | undefined {
        let rootFolders: string[] = [];
        let valid = true;
        const rootFolder = vscode.workspace.getConfiguration('todo-tree.general').get<string>('rootFolder', '');
        if (rootFolder.indexOf('${workspaceFolder}') > -1) {
            if (vscode.workspace.workspaceFolders) {
                vscode.workspace.workspaceFolders.map(function (folder) {
                    let path = rootFolder;
                    path = path.replace(/\$\{workspaceFolder\}/g, folder.uri.fsPath);
                    rootFolders.push(path);
                });
            } else {
                valid = false;
            }
        } else if (rootFolder !== '') {
            //Using the VS Code URI api to get the fspath, which will follow case sensitivity of platform
            rootFolders.push(vscode.Uri.file(rootFolder).fsPath);
        }

        rootFolders = rootFolders.map(function (rootFolder) {
            return utils.replaceEnvironmentVariables(rootFolder);
        });

        const includes = vscode.workspace
            .getConfiguration('todo-tree.filtering')
            .get<string[]>('includedWorkspaces', []);
        const excludes = vscode.workspace
            .getConfiguration('todo-tree.filtering')
            .get<string[]>('excludedWorkspaces', []);

        if (valid === true) {
            rootFolders = rootFolders.filter(function (folder) {
                return utils.isIncluded(folder, includes, excludes);
            });
        }

        return valid === true ? rootFolders : undefined;
    }

    function rebuild() {
        return runScan('workspace');
    }

    async function runScan(scope: Scope) {
        if (scope !== 'workspace' && !vscode.workspace.isTrusted) {
            vscode.window.showWarningMessage('Todo Tree: Git scans require a trusted workspace.');
            return;
        }
        const roots = scope === 'workspace' ? [...(getRootFolders() || [])] : getGitRoots();
        if (scope === 'workspace') {
            if (config.scanMode() === SCAN_MODE_CURRENT_FILE || config.scanMode() === SCAN_MODE_OPEN_FILES)
                roots.length = 0;
            else if (!roots.length) searchWorkspaces(roots);
        } else if (!roots.length) {
            vscode.window.showInformationMessage('Todo Tree: Open a Git workspace first.');
            return;
        }
        clearTimeout(rescanTimer);
        if (session.busy) ripgrep.kill();
        const job = session.start(scope);
        interrupted = false;
        statusBarIndicator.text = '$(sync~spin) Todo Tree';
        statusBarIndicator.command = 'todo-tree.stopScan';
        statusBarIndicator.tooltip = 'Click to interrupt scan';
        statusBarIndicator.show();
        dashboard.refresh();
        try {
            config.refreshTagGroupLookup();
            try {
                new RegExp(config.subTagRegex());
            } catch (e) {
                throw new Error('Invalid todo-tree.regex.subTagRegex. ' + String(e));
            }
            let index = new ResultIndex();
            let message = '';
            if (scope === 'workspace') {
                if (config.shouldIgnoreGitSubmodules()) {
                    const excludes = roots.flatMap((root) => utils.getSubmoduleExcludeGlobs(root));
                    await context.workspaceState.update('submoduleExcludeGlobs', excludes);
                }
                const filterInHost = !vscode.workspace
                    .getConfiguration('todo-tree.filtering')
                    .get('passGlobsToRipgrep');
                for (const root of roots) {
                    if (!job.current()) return;
                    const matches = await scanPath(root, false, job.current);
                    if (!job.current()) return;
                    const included = new Map<string, boolean>();
                    for (const match of matches) {
                        if (filterInHost) {
                            const key = match.uri.fsPath;
                            if (!included.has(key)) included.set(key, isIncluded(match.uri));
                            if (!included.get(key)) continue;
                        }
                        index.add(match);
                    }
                }
                // Overlay the latest document versions just before publishing, never an earlier disk version.
                if (config.scanMode() !== SCAN_MODE_WORKSPACE_ONLY) {
                    for (const doc of vscode.workspace.textDocuments) {
                        if (!doc.isClosed && shouldScanDocument(doc)) index.replace(doc.uri, bufferMatches(doc));
                    }
                }
            } else {
                const result = await gitScanner.scanGitFiles({
                    roots,
                    staged: scope === 'staged',
                    current: job.current,
                    included: isIncluded,
                    scanFile: (file, root) => scanPath(file, true, job.current, root),
                    regex: () => utils.getRegexForEditorSearch(true),
                    maxFileSize: vscode.workspace
                        .getConfiguration('todo-tree.scanner')
                        .get<number>('maxFileSize', 1048576),
                });
                index = result.index;
                message = result.count ? 'Git · ' + scope + ' (' + result.count + ')' : 'No ' + scope + ' files found.';
            }
            if (!job.current()) return;
            provider.replaceSnapshot(vscode.workspace.workspaceFolders, index, currentFilter);
            if (!job.commit(index)) return;
            todoTreeView.message = message;
            if (index.containsMarkdown()) checkForMarkdownUpgrade();
            updateInformation();
            refreshTree();
            dashboard.refresh();
            return { scope, elapsedMs: session.elapsedMs };
        } catch (error) {
            if (!job.current()) return;
            session.cancel();
            updateInformation();
            dashboard.refresh();
            const message = error instanceof Error ? error.message : String(error);
            vscode.window.showErrorMessage('Todo Tree: ' + message);
            return { error: message };
        }
    }

    function triggerRescan() {
        clearTimeout(rescanTimer);
        rescanTimer = setTimeout(function () {
            if (session.busy) triggerRescan();
            else if (!interrupted) void runScan(session.scope);
        }, 1000);
    }

    function resetGitWatcher() {
        function checkGitHead() {
            if (vscode.workspace.workspaceFolders) {
                vscode.workspace.workspaceFolders.map(function (folder) {
                    child_process.execFile(
                        'git',
                        ['rev-parse', 'HEAD'],
                        { cwd: folder.uri.fsPath, windowsHide: true },
                        (err, stdout) => {
                            if (err) return;
                            const gitHead = stdout.toString();
                            if (
                                lastGitHead[folder.uri.fsPath] !== undefined &&
                                gitHead !== lastGitHead[folder.uri.fsPath]
                            ) {
                                debug('Rescan triggered by change to git repository');
                                triggerRescan();
                            }
                            lastGitHead[folder.uri.fsPath] = gitHead;
                        }
                    );
                });
            }
        }

        const timerInterval = vscode.workspace
            .getConfiguration('todo-tree.general')
            .get<number>('automaticGitRefreshInterval', 0);

        if (autoGitRefreshTimer) {
            clearInterval(autoGitRefreshTimer);
        }

        if (timerInterval > 0 && vscode.workspace.isTrusted) {
            debug('Setting automatic Git refresh interval to ' + timerInterval + ' seconds');
            autoGitRefreshTimer = setInterval(checkGitHead, timerInterval * 1000);
        } else {
            debug('Automatic Git refresh disabled');
        }
    }

    function resetPeriodicRefresh() {
        const timerInterval = vscode.workspace
            .getConfiguration('todo-tree.general')
            .get<number>('periodicRefreshInterval', 0);

        if (periodicRefreshTimer) {
            clearInterval(periodicRefreshTimer);
        }

        if (timerInterval > 0) {
            debug('Setting periodic refresh interval to ' + timerInterval + ' minutes');
            periodicRefreshTimer = setInterval(triggerRescan, timerInterval * 1000 * 60);
        } else {
            debug('Periodic refresh disabled');
        }
    }

    function setButtonsAndContext() {
        const c = vscode.workspace.getConfiguration('todo-tree');
        const isTagsOnly = context.workspaceState.get('tagsOnly', c.get('tree.tagsOnly', false));
        const isGroupedByTag = context.workspaceState.get('groupedByTag', c.get('tree.groupedByTag', false));
        const isGroupedBySubTag = context.workspaceState.get('groupedBySubTag', c.get('tree.groupedBySubTag', false));
        const isCollapsible = !isTagsOnly || isGroupedByTag || isGroupedBySubTag;
        const includeGlobs = context.workspaceState.get<string[]>('includeGlobs') || [];
        const excludeGlobs = context.workspaceState.get<string[]>('excludeGlobs') || [];
        const hasSubTags = provider.hasSubTags();

        const buttons = c.get<Record<string, boolean>>('tree.buttons', {});
        const showRevealButton = buttons.reveal === true;
        const showScanModeButton = buttons.scanMode === true;
        const showViewStyleButton = buttons.viewStyle === true;
        const showGroupByTagButton = buttons.groupByTag === true;
        const showGroupBySubTagButton = buttons.groupBySubTag === true;
        const showFilterButton = buttons.filter === true;
        const showRefreshButton = buttons.refresh === true;
        const showExpandButton = buttons.expand === true;
        const showExportButton = buttons.export === true;

        vscode.commands.executeCommand(
            'setContext',
            'todo-tree-show-reveal-button',
            showRevealButton && !c.get('tree.trackFile', false)
        );
        vscode.commands.executeCommand('setContext', 'todo-tree-show-scan-mode-button', showScanModeButton);
        vscode.commands.executeCommand('setContext', 'todo-tree-show-view-style-button', showViewStyleButton);
        vscode.commands.executeCommand('setContext', 'todo-tree-show-group-by-tag-button', showGroupByTagButton);
        vscode.commands.executeCommand('setContext', 'todo-tree-show-group-by-sub-tag-button', showGroupBySubTagButton);
        vscode.commands.executeCommand('setContext', 'todo-tree-show-filter-button', showFilterButton);
        vscode.commands.executeCommand('setContext', 'todo-tree-show-refresh-button', showRefreshButton);
        vscode.commands.executeCommand('setContext', 'todo-tree-show-expand-button', showExpandButton);
        vscode.commands.executeCommand('setContext', 'todo-tree-show-export-button', showExportButton);

        vscode.commands.executeCommand(
            'setContext',
            'todo-tree-expanded',
            context.workspaceState.get('expanded', c.get('tree.expanded', false))
        );
        vscode.commands.executeCommand(
            'setContext',
            'todo-tree-flat',
            context.workspaceState.get('flat', c.get('tree.flat', false))
        );
        vscode.commands.executeCommand('setContext', 'todo-tree-tags-only', isTagsOnly);
        vscode.commands.executeCommand('setContext', 'todo-tree-grouped-by-tag', isGroupedByTag);
        vscode.commands.executeCommand('setContext', 'todo-tree-grouped-by-sub-tag', isGroupedBySubTag);
        vscode.commands.executeCommand(
            'setContext',
            'todo-tree-filtered',
            context.workspaceState.get('filtered', false)
        );
        vscode.commands.executeCommand('setContext', 'todo-tree-collapsible', isCollapsible);
        vscode.commands.executeCommand(
            'setContext',
            'todo-tree-folder-filter-active',
            includeGlobs.length + excludeGlobs.length > 0
        );
        vscode.commands.executeCommand('setContext', 'todo-tree-global-filter-active', currentFilter);
        vscode.commands.executeCommand(
            'setContext',
            'todo-tree-can-toggle-compact-folders',
            vscode.workspace.getConfiguration('explorer').get('compactFolders') === true
        );
        vscode.commands.executeCommand('setContext', 'todo-tree-has-sub-tags', hasSubTags);

        vscode.commands.executeCommand('setContext', 'todo-tree-scan-mode', config.scanMode());

        clearTimeout(hideTimeout);
        hideTimeout = setTimeout(hideTreeIfEmpty, 1000);
    }

    function hideTreeIfEmpty() {
        let children = provider.getChildren();
        children = children.filter(function (child) {
            return child.isStatusNode !== true;
        });

        if (vscode.workspace.getConfiguration('todo-tree').get<boolean>('tree.hideTreeWhenEmpty') === true) {
            vscode.commands.executeCommand('setContext', 'todo-tree-is-empty', children.length === 0);
        } else {
            vscode.commands.executeCommand('setContext', 'todo-tree-is-empty', false);
        }
    }

    function isIncluded(uri: vscode.Uri) {
        if (uri.fsPath) {
            const includeGlobs = vscode.workspace
                .getConfiguration('todo-tree.filtering')
                .get<string[]>('includeGlobs', []);
            let excludeGlobs = vscode.workspace
                .getConfiguration('todo-tree.filtering')
                .get<string[]>('excludeGlobs', []);
            const includeHiddenFiles = vscode.workspace
                .getConfiguration('todo-tree.filtering')
                .get<boolean>('includeHiddenFiles', false);

            const tempIncludeGlobs = context.workspaceState.get<string[]>('includeGlobs') || [];
            const tempExcludeGlobs = context.workspaceState.get<string[]>('excludeGlobs') || [];

            if (config.shouldUseBuiltInFileExcludes()) {
                excludeGlobs = addGlobs(vscode.workspace.getConfiguration('files.exclude'), excludeGlobs);
            }

            if (config.shouldUseBuiltInSearchExcludes()) {
                excludeGlobs = addGlobs(vscode.workspace.getConfiguration('search.exclude'), excludeGlobs);
            }

            const relative = path.relative(getRootForFile(uri.fsPath), uri.fsPath);
            const isHidden = utils.isHidden(relative);
            const included = utils.isIncluded(
                uri.fsPath,
                includeGlobs.concat(tempIncludeGlobs),
                excludeGlobs.concat(tempExcludeGlobs),
                relative
            );

            return included && (!isHidden || includeHiddenFiles);
        }

        return false;
    }

    function shouldScanDocument(document: vscode.TextDocument) {
        return (
            (document.isDirty || !closedTabs.has(document)) &&
            config.isValidScheme(document.uri) &&
            isIncluded(document.uri) === true &&
            (config.scanMode() !== SCAN_MODE_CURRENT_FILE || document === lastEditor)
        );
    }

    function getRootForFile(filename: string) {
        return gitScanner.getRootForFile(filename, getRootFolders);
    }

    function getGitRoots() {
        return gitScanner.getGitRoots(getRootFolders);
    }

    function scanGitFiles(staged: boolean) {
        return runScan(staged ? 'staged' : 'changed');
    }

    function bufferMatches(document: vscode.TextDocument): SearchResult[] {
        return scanBuffer(document.uri, document.getText(), utils.getRegexForEditorSearch(true), (line) =>
            utils.removeLineComments(line, document.fileName)
        );
    }

    function removeFile(uri: vscode.Uri) {
        if (session.scope !== 'workspace') return;
        session.index.replace(uri, []);
        provider.removeFile(uri);
        addResultsToTree();
    }

    function refreshFile(document: vscode.TextDocument) {
        session.forget(document.uri.toString());
        if (document.isClosed || session.scope !== 'workspace' || !shouldScanDocument(document)) return;
        const matches = bufferMatches(document);
        session.index.replace(document.uri, matches);
        provider.removeFile(document.uri, matches.length > 0);
        addResultsToTree();
    }

    function refresh() {
        session.index.markAsNotAdded();

        provider.clear(vscode.workspace.workspaceFolders);
        provider.rebuild();

        addResultsToTree();
        setButtonsAndContext();
    }

    function clearExpansionStateAndRefresh() {
        provider.clearExpansionState();
        refresh();
    }

    function showFlatView() {
        context.workspaceState.update('tagsOnly', false);
        context.workspaceState.update('flat', true).then(refresh);
    }

    function showTagsOnlyView() {
        context.workspaceState.update('flat', false);
        context.workspaceState.update('tagsOnly', true).then(refresh);
    }

    function showTreeView() {
        context.workspaceState.update('tagsOnly', false);
        context.workspaceState.update('flat', false).then(refresh);
    }

    function collapse() {
        context.workspaceState.update('expanded', false).then(clearExpansionStateAndRefresh);
    }
    function expand() {
        context.workspaceState.update('expanded', true).then(clearExpansionStateAndRefresh);
    }
    function groupByTag() {
        context.workspaceState.update('groupedByTag', true).then(refresh);
    }
    function ungroupByTag() {
        context.workspaceState.update('groupedByTag', false).then(refresh);
    }
    function groupBySubTag() {
        context.workspaceState.update('groupedBySubTag', true).then(refresh);
    }
    function ungroupBySubTag() {
        context.workspaceState.update('groupedBySubTag', false).then(refresh);
    }

    function clearTreeFilter() {
        currentFilter = undefined;
        context.workspaceState.update('filtered', false);
        context.workspaceState.update('currentFilter', undefined);
        provider.clearTreeFilter();
        updateInformation();
        refreshTree();
        dashboard.refresh();
    }

    function applyTreeFilter(term: string | undefined) {
        currentFilter = term;
        if (currentFilter) {
            context.workspaceState.update('filtered', true);
            context.workspaceState.update('currentFilter', currentFilter);
            provider.filter(currentFilter);
            updateInformation();
            refreshTree();
        } else {
            clearTreeFilter();
        }
        dashboard.refresh();
    }

    function addTag(tag: string) {
        const tags = vscode.workspace.getConfiguration('todo-tree.general').get<string[]>('tags', []);
        if (tags.indexOf(tag) === -1) {
            tags.push(tag);
            vscode.workspace.getConfiguration('todo-tree.general').update('tags', tags, true);
        }
    }

    function addTagDialog() {
        vscode.window.showInputBox({ prompt: 'New tag', placeHolder: 'e.g. FIXME' }).then(function (tag) {
            if (tag) {
                addTag(tag);
            }
        });
    }

    function removeTagDialog() {
        let tags = vscode.workspace.getConfiguration('todo-tree.general').get<string[]>('tags', []);
        vscode.window
            .showQuickPick(tags, {
                matchOnDetail: true,
                matchOnDescription: true,
                canPickMany: true,
                placeHolder: 'Select tags to remove',
            })
            .then(function (tagsToRemove) {
                if (tagsToRemove) {
                    tagsToRemove.map((tag) => {
                        tags = tags.filter((t) => tag !== t);
                    });
                    vscode.workspace.getConfiguration('todo-tree.general').update('tags', tags, true);
                }
            });
    }

    function scanWorkspaceAndOpenFiles() {
        vscode.workspace
            .getConfiguration('todo-tree.tree')
            .update('scanMode', SCAN_MODE_WORKSPACE_AND_OPEN_FILES, vscode.ConfigurationTarget.Workspace);
    }

    function scanOpenFilesOnly() {
        vscode.workspace
            .getConfiguration('todo-tree.tree')
            .update('scanMode', SCAN_MODE_OPEN_FILES, vscode.ConfigurationTarget.Workspace);
    }

    function scanCurrentFileOnly() {
        vscode.workspace
            .getConfiguration('todo-tree.tree')
            .update('scanMode', SCAN_MODE_CURRENT_FILE, vscode.ConfigurationTarget.Workspace);
    }

    function scanWorkspaceOnly() {
        vscode.workspace
            .getConfiguration('todo-tree.tree')
            .update('scanMode', SCAN_MODE_WORKSPACE_ONLY, vscode.ConfigurationTarget.Workspace);
    }

    function checkForMarkdownUpgrade() {
        configMigrator.checkForMarkdownUpgrade({ context: context, debug: debug, addTag: addTag });
    }

    function register() {
        function migrateSettings() {
            configMigrator.migrateSettings({ context: context, debug: debug, addTag: addTag });
        }

        function showInTree(uri: vscode.Uri) {
            provider.getElement(uri.fsPath, function (element) {
                if (todoTreeView.visible === true) {
                    todoTreeView.reveal(element, { focus: false, select: true });
                }
            });
        }

        function documentChanged(document?: vscode.TextDocument) {
            if (document) {
                vscode.window.visibleTextEditors.map((editor) => {
                    if (document === editor.document && config.isValidScheme(document.uri)) {
                        if (isIncluded(document.uri)) {
                            highlights.triggerHighlight(editor);
                        }
                    }
                });

                if (config.isValidScheme(document.uri) && path.basename(document.fileName) !== 'settings.json') {
                    if (shouldRefreshFile()) {
                        session.schedule(document.uri.toString(), () => refreshFile(document));
                    }
                }
            } else {
                vscode.window.visibleTextEditors.map((editor) => {
                    if (config.isValidScheme(editor.document.uri)) {
                        if (isIncluded(editor.document.uri)) {
                            highlights.triggerHighlight(editor);
                        }
                    }
                });
            }
        }

        function validateColours() {
            const invalidColourMessage = colours.validateColours(vscode.workspace);
            if (invalidColourMessage) {
                vscode.window.showWarningMessage('Todo Tree: ' + invalidColourMessage);
            }
            const invalidIconColourMessage = colours.validateIconColours(vscode.workspace);
            if (invalidIconColourMessage) {
                vscode.window.showWarningMessage('Todo Tree: ' + invalidIconColourMessage);
            }
        }

        function validateIcons() {
            const invalidIconMessage = icons.validateIcons(vscode.workspace);
            if (invalidIconMessage) {
                vscode.window.showWarningMessage('Todo Tree: ' + invalidIconMessage);
            }
        }

        function validatePlaceholders() {
            const unexpectedPlaceholders: string[] = [];
            utils.formatLabel(config.labelFormat(), {}, unexpectedPlaceholders);
            if (unexpectedPlaceholders.length > 0) {
                vscode.window.showErrorMessage(
                    'Todo Tree: Unexpected placeholders (' + unexpectedPlaceholders.join(',') + ')'
                );
            }
        }

        function shouldRefreshFile() {
            return (
                vscode.workspace.getConfiguration('todo-tree.tree').get<boolean>('autoRefresh', true) === true &&
                config.scanMode() !== SCAN_MODE_WORKSPACE_ONLY
            );
        }

        context.subscriptions.push(
            vscode.commands.registerCommand('todo-tree.openUrl', (url) => {
                debug('Opening ' + url);
                vscode.env.openExternal(vscode.Uri.parse(url));
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand('todo-tree.filter', function () {
                vscode.window
                    .showInputBox({
                        prompt: 'Filter tree · owner:alice label:api is:overdue -path:test',
                        value: currentFilter,
                    })
                    .then(function (term) {
                        if (term !== undefined) applyTreeFilter(term);
                    });
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand('todo-tree.openDashboard', function () {
                dashboard.show(context, session, {
                    rebuild: rebuild,
                    clearTreeFilter: clearTreeFilter,
                    applyFilter: applyTreeFilter,
                    scanChangedFiles: function () {
                        return scanGitFiles(false);
                    },
                    scanStagedFiles: function () {
                        return scanGitFiles(true);
                    },
                });
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand('todo-tree.stopScan', function () {
                clearTimeout(rescanTimer);
                session.cancel();
                dashboard.refresh();
                ripgrep.kill();
                scannerClient.kill();
                statusBarIndicator.text = 'Todo-Tree: Scanning interrupted.';
                statusBarIndicator.tooltip = 'Click to restart';
                statusBarIndicator.command = 'todo-tree.refresh';
                interrupted = true;
            })
        );

        exportManager.registerCommand(context, utils);

        scopeManager
            .registerCommands({
                context: context,
                debug: debug,
                rebuild: rebuild,
                clearTreeFilter: clearTreeFilter,
                locateWorkspaceNode: tree.locateWorkspaceNode,
                createFolderGlob: utils.createFolderGlob,
                toGlobArray: utils.toGlobArray,
            })
            .forEach(function (d) {
                context.subscriptions.push(d);
            });

        context.subscriptions.push(
            vscode.commands.registerCommand('todo-tree.resetCache', function () {
                function purgeFolder(folder: string | undefined) {
                    if (!folder || !fs.existsSync(folder)) {
                        return;
                    }
                    fs.readdir(folder, function (err, files) {
                        if (err) {
                            return;
                        }
                        files.map(function (file) {
                            fs.unlinkSync(path.join(folder, file));
                        });
                    });
                }

                context.workspaceState.update('includeGlobs', []);
                context.workspaceState.update('excludeGlobs', []);
                context.workspaceState.update('expandedNodes', {});
                context.workspaceState.update('submoduleExcludeGlobs', []);
                context.workspaceState.update('buildCounter', undefined);
                context.workspaceState.update('currentFilter', undefined);
                context.workspaceState.update('filtered', undefined);
                context.workspaceState.update('tagsOnly', undefined);
                context.workspaceState.update('flat', undefined);
                context.workspaceState.update('expanded', undefined);
                context.workspaceState.update('grouped', undefined);
                context.globalState.update('migratedVersion', undefined);
                context.globalState.update('ignoreMarkdownUpdate', undefined);

                purgeFolder(storagePath.getStoragePath(context));
                purgeFolder(context.globalStorageUri && context.globalStorageUri.fsPath);
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand('todo-tree.reveal', function () {
                if (vscode.window.activeTextEditor) {
                    showInTree(vscode.window.activeTextEditor.document.uri);
                }
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand('todo-tree.toggleItemCounts', function () {
                const current = vscode.workspace.getConfiguration('todo-tree.tree').get('showCountsInTree');
                vscode.workspace
                    .getConfiguration('todo-tree.tree')
                    .update('showCountsInTree', !current, vscode.ConfigurationTarget.Workspace);
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand('todo-tree.toggleBadges', function () {
                const current = vscode.workspace.getConfiguration('todo-tree.tree').get('showBadges');
                vscode.workspace
                    .getConfiguration('todo-tree.tree')
                    .update('showBadges', !current, vscode.ConfigurationTarget.Workspace);
            })
        );

        context.subscriptions.push(
            vscode.commands.registerCommand('todo-tree.toggleCompactFolders', function () {
                const current = vscode.workspace.getConfiguration('todo-tree.tree').get('disableCompactFolders');
                vscode.workspace
                    .getConfiguration('todo-tree.tree')
                    .update('disableCompactFolders', !current, vscode.ConfigurationTarget.Workspace);
            })
        );

        navigationCommands.register(context, utils);
        debtReport.registerCommand(context);
        agentInterface
            .registerCommands({
                context: context,
                getRootFolders: getGitRoots,
                getOptions: getOptions,
                scannerClient: scannerClient,
                outputChannel: outputChannel,
            })
            .forEach(function (d) {
                context.subscriptions.push(d);
            });

        context.subscriptions.push(
            todoTreeView.onDidExpandElement(function (e) {
                provider.setExpanded(e.element.fsPath, true);
            })
        );
        context.subscriptions.push(
            todoTreeView.onDidCollapseElement(function (e) {
                provider.setExpanded(e.element.fsPath, false);
            })
        );

        commands.registerMany(context, [
            { command: 'todo-tree.queryTasks', handler: (input) => dashboard.queryTasks(session, input) },
            { command: 'todo-tree.findTask', handler: () => dashboard.findTask(session) },
            { command: 'todo-tree.filterClear', handler: clearTreeFilter },
            { command: 'todo-tree.refresh', handler: rebuild },
            {
                command: 'todo-tree.scanChangedFilesOnly',
                handler: () => scanGitFiles(false),
            },
            {
                command: 'todo-tree.scanStagedFilesOnly',
                handler: () => scanGitFiles(true),
            },
            { command: 'todo-tree.showFlatView', handler: showFlatView },
            { command: 'todo-tree.showTagsOnlyView', handler: showTagsOnlyView },
            { command: 'todo-tree.showTreeView', handler: showTreeView },
            { command: 'todo-tree.expand', handler: expand },
            { command: 'todo-tree.collapse', handler: collapse },
            { command: 'todo-tree.groupByTag', handler: groupByTag },
            { command: 'todo-tree.ungroupByTag', handler: ungroupByTag },
            { command: 'todo-tree.groupBySubTag', handler: groupBySubTag },
            { command: 'todo-tree.ungroupBySubTag', handler: ungroupBySubTag },
            { command: 'todo-tree.addTag', handler: addTagDialog },
            { command: 'todo-tree.removeTag', handler: removeTagDialog },
            { command: 'todo-tree.onStatusBarClicked', handler: onStatusBarClicked },
            { command: 'todo-tree.scanWorkspaceAndOpenFiles', handler: scanWorkspaceAndOpenFiles },
            { command: 'todo-tree.scanOpenFilesOnly', handler: scanOpenFilesOnly },
            { command: 'todo-tree.scanCurrentFileOnly', handler: scanCurrentFileOnly },
            { command: 'todo-tree.scanWorkspaceOnly', handler: scanWorkspaceOnly },
        ]);

        const onFilesChanged = () => {
            if (session.elapsedMs === undefined && !session.busy) return;
            if (!vscode.workspace.getConfiguration('todo-tree.tree').get('autoRefresh', true)) return;
            if (
                session.scope === 'workspace' &&
                [SCAN_MODE_OPEN_FILES, SCAN_MODE_CURRENT_FILE].includes(config.scanMode())
            )
                return;
            if (session.scope !== 'staged') triggerRescan();
        };
        // Edits from generators, terminals and other editors do not fire VS Code's document events.
        // Coalesce bursts into one pass so the scanner still enforces ignore files and workspace globs.
        const watcher = vscode.workspace.createFileSystemWatcher('**/*');
        const onDiskChange = (uri: vscode.Uri) => {
            if (uri.scheme !== 'file' || session.scope === 'staged') return;
            const relative = vscode.workspace.asRelativePath(uri, false).replace(/\\/g, '/');
            if (/(^|\/)(\.git|node_modules)(\/|$)/.test(relative)) return;
            if (
                config.scanMode() === SCAN_MODE_WORKSPACE_AND_OPEN_FILES &&
                session.scope === 'workspace' &&
                vscode.workspace.textDocuments.some(
                    (doc) => !closedTabs.has(doc) && doc.uri.toString() === uri.toString()
                )
            )
                return;
            onFilesChanged();
        };
        context.subscriptions.push(
            watcher,
            watcher.onDidCreate(onDiskChange),
            watcher.onDidChange(onDiskChange),
            watcher.onDidDelete(onDiskChange),
            vscode.workspace.onDidCreateFiles(onFilesChanged),
            vscode.workspace.onDidRenameFiles(onFilesChanged),
            vscode.workspace.onDidDeleteFiles(onFilesChanged),
            vscode.workspace.onDidSaveTextDocument((doc) => {
                if (
                    doc.uri.scheme === 'file' &&
                    (session.scope === 'changed' || config.scanMode() === SCAN_MODE_WORKSPACE_ONLY)
                )
                    onFilesChanged();
            }),
            vscode.workspace.onDidGrantWorkspaceTrust(() => {
                config.clearCache();
                resetGitWatcher();
                void rebuild();
            })
        );
        context.subscriptions.push(
            vscode.window.tabGroups.onDidChangeTabs(({ closed, opened }) => {
                if (!closed.length && !opened.length) return;
                const files = (tabs: readonly vscode.Tab[]) =>
                    new Set(
                        tabs.flatMap(({ input }) =>
                            input instanceof vscode.TabInputText
                                ? [input.uri.toString()]
                                : input instanceof vscode.TabInputTextDiff
                                  ? [input.modified.toString(), input.original.toString()]
                                  : []
                        )
                    );
                const removed = files(closed),
                    remaining = files(vscode.window.tabGroups.all.flatMap((group) => group.tabs));
                for (const doc of vscode.workspace.textDocuments) {
                    if (doc.uri.scheme !== 'file') continue;
                    const key = doc.uri.toString();
                    if (remaining.has(key)) {
                        if (closedTabs.delete(doc) && shouldRefreshFile()) refreshFile(doc);
                    } else if (removed.has(key) && !doc.isDirty) {
                        closedTabs.add(doc);
                        session.forget(key);
                        if (session.scope !== 'workspace' || !shouldRefreshFile()) continue;
                        if (config.scanMode() === SCAN_MODE_WORKSPACE_AND_OPEN_FILES) onFilesChanged();
                        else removeFile(doc.uri);
                    }
                }
            })
        );
        fileWatcher.register(context, {
            config: config,
            removeFile,
            forgetFile: (uri) => session.forget(uri.toString()),
            rebuild: () => {
                if (session.scope === 'workspace') void rebuild();
            },
            getSelectedDocument: function () {
                return selectedDocument;
            },
            setSelectedDocument: function (value) {
                selectedDocument = value;
            },
            showInTree: showInTree,
            refreshFile: refreshFile,
            shouldRefreshFile: shouldRefreshFile,
            isIncluded: isIncluded,
            updateInformation: updateInformation,
            documentChanged: documentChanged,
            // An open buffer can overlay an ignored, removed or externally changed file.
            // Reapply the scanner's disk rules when the overlay disappears.
            restoreDisk: (uri) => {
                if (session.scope === 'workspace' && session.index.has(uri)) onFilesChanged();
            },
        });

        context.subscriptions.push(
            vscode.workspace.onDidChangeConfiguration(function (e) {
                if (
                    e.affectsConfiguration('todo-tree') ||
                    e.affectsConfiguration('search.exclude') ||
                    e.affectsConfiguration('files.exclude') ||
                    e.affectsConfiguration('explorer.compactFolders')
                ) {
                    config.clearCache();
                    if (
                        e.affectsConfiguration('todo-tree.scanner') ||
                        e.affectsConfiguration('todo-tree.general.rootFolder') ||
                        e.affectsConfiguration('search.exclude') ||
                        e.affectsConfiguration('files.exclude') ||
                        e.affectsConfiguration('todo-tree.filtering') ||
                        e.affectsConfiguration('todo-tree.regex') ||
                        e.affectsConfiguration('todo-tree.general.tags')
                    )
                        scannerClient.kill();

                    if (
                        e.affectsConfiguration('todo-tree.highlights.enabled') ||
                        e.affectsConfiguration('todo-tree.highlights.useColourScheme') ||
                        e.affectsConfiguration('todo-tree.highlights.foregroundColourScheme') ||
                        e.affectsConfiguration('todo-tree.highlights.backgroundColourScheme') ||
                        e.affectsConfiguration('todo-tree.highlights.defaultHighlight') ||
                        e.affectsConfiguration('todo-tree.highlights.customHighlight')
                    ) {
                        validateColours();
                        validateIcons();
                        documentChanged();
                    } else if (e.affectsConfiguration('todo-tree.tree.labelFormat')) {
                        validatePlaceholders();
                    } else if (e.affectsConfiguration('todo-tree.general.debug')) {
                        resetOutputChannel();
                    } else if (e.affectsConfiguration('todo-tree.general.automaticGitRefreshInterval')) {
                        resetGitWatcher();
                    } else if (e.affectsConfiguration('todo-tree.general.periodicRefreshInterval')) {
                        resetPeriodicRefresh();
                    }

                    if (e.affectsConfiguration('todo-tree.general.tagGroups')) {
                        void runScan(session.scope);
                        documentChanged();
                    } else if (
                        e.affectsConfiguration('todo-tree.tree.showCountsInTree') ||
                        e.affectsConfiguration('todo-tree.tree.showBadges')
                    ) {
                        refresh();
                    } else if (
                        e.affectsConfiguration('todo-tree.filtering') ||
                        e.affectsConfiguration('todo-tree.regex') ||
                        e.affectsConfiguration('todo-tree.ripgrep') ||
                        e.affectsConfiguration('todo-tree.scanner') ||
                        e.affectsConfiguration('todo-tree.tree') ||
                        e.affectsConfiguration('todo-tree.general.rootFolder') ||
                        e.affectsConfiguration('todo-tree.general.tags') ||
                        e.affectsConfiguration('search.exclude') ||
                        e.affectsConfiguration('files.exclude')
                    ) {
                        void runScan(e.affectsConfiguration('todo-tree.tree.scanMode') ? 'workspace' : session.scope);
                        documentChanged();
                    } else if (e.affectsConfiguration('todo-tree.general.showActivityBarBadge')) {
                        updateInformation();
                    } else {
                        refresh();
                    }

                    setButtonsAndContext();
                }
            })
        );

        context.subscriptions.push(
            vscode.workspace.onDidChangeWorkspaceFolders(function () {
                scannerClient.kill();
                void runScan(session.scope);
            })
        );

        context.subscriptions.push(
            vscode.workspace.onDidChangeTextDocument(function (e) {
                documentChanged(e.document);
            })
        );

        resetOutputChannel();

        migrateSettings();
        validateColours();
        validateIcons();
        validatePlaceholders();
        setButtonsAndContext();
        resetGitWatcher();
        resetPeriodicRefresh();

        if (vscode.workspace.getConfiguration('todo-tree.tree').get<boolean>('scanAtStartup', true) === true) {
            void rebuild();
            if (vscode.window.activeTextEditor) {
                documentChanged(vscode.window.activeTextEditor.document);
            }
        } else {
            todoTreeView.message = 'Click the refresh button to scan...';
        }
    }

    register();
}

export function deactivate(): void {
    ripgrep.kill();
    scannerClient.kill();
    if (provider) {
        provider.clear([]);
    }
}

function addGlobs(config: vscode.WorkspaceConfiguration, globs: string[]): string[] {
    const globList = Object.keys(config);
    globList.map(function (glob) {
        if (config.get(glob) === true) {
            globs.push(glob);
        }
    });
    return globs;
}
