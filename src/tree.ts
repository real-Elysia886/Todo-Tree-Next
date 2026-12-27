import { taskText } from '../core/pattern';
import * as vscode from 'vscode';
import * as path from 'path';

import * as utils from './utils';
import * as icons from './icons';
import * as config from './config';
import * as filterQuery from './filterQuery';

import type { ResultIndex, SearchResult } from './searchResults';
interface ExportNode {
    [name: string]: string | ExportNode;
}
export interface TreeNode {
    type: string;
    fsPath: string;
    label: string;
    nodes?: TreeNode[];
    id: number;
    visible: boolean;
    hidden?: boolean;
    isFolder?: boolean;
    isWorkspaceNode?: boolean;
    isRootTagNode?: boolean;
    isStatusNode?: boolean;
    isExtraLine?: boolean;
    notExported?: boolean;
    pathElement?: string;
    queryFile?: string;
    queryText?: string;
    pathLabel?: string;
    tag?: string;
    subTag?: string;
    actualTag?: string;
    line?: number;
    column?: number;
    endColumn?: number;
    uri?: vscode.Uri;
    parent?: TreeNode;
    after?: string;
    before?: string;
    priority?: string;
    assignee?: string;
    dueDate?: string;
    labels?: string[];
    severity?: string;
    text?: string;
    extraLines?: TreeNode[];
    expanded?: boolean;
    showCount?: boolean;
    tooltip?: string;
    icon?: string;
    empty?: boolean;
    description?: string;
}

interface PathNode extends TreeNode {
    type: 'path';
    nodes: TreeNode[];
}
interface TaskNode extends TreeNode {
    type: 'todo';
    tag: string;
    line: number;
    column: number;
    endColumn: number;
    extraLines: TreeNode[];
}
interface ScanResult extends SearchResult {
    expanded?: boolean;
}
let workspaceFolders: readonly vscode.WorkspaceFolder[] | undefined;
let nodes: TreeNode[] = [];
let currentFilter: string | undefined;

const tagNodeMap = new Map<string, PathNode>();
const todoNodeSet = new Set<string>();

function tagKey(tag: string, caseSensitive: boolean): string {
    return caseSensitive ? tag : tag.toLowerCase();
}

// Preserve the original key for the common case and disambiguate collisions in a JSON object.
function exportKey(parent: ExportNode, label: string, detail: string): string {
    if (!Object.hasOwn(parent, label)) return label;
    const key = label + ' (' + detail + ')';
    let unique = key,
        suffix = 2;
    while (Object.hasOwn(parent, unique)) unique = key + ' ' + suffix++;
    return unique;
}

function todoKey(node: TreeNode): string {
    return (
        (node.uri?.scheme === 'file' ? node.fsPath : (node.uri?.toString() ?? node.fsPath)) +
        ':' +
        (node.line || 0) +
        ':' +
        (node.column || 0)
    );
}

const PATH = 'path';
const TODO = 'todo';

let buildCounter = 1;
let nodeCounter = 1;

let expandedNodes: Record<string, boolean> = {};

let treeHasSubTags = false;

const isVisible = (node: TreeNode) => node.visible && !node.hidden;
const isTodoNode = (node: TreeNode): node is TaskNode => node.type === TODO;
const isPathNode = (node: TreeNode): node is PathNode => node.type === PATH;

type Compare = (a: TreeNode, b: TreeNode) => number;
function sortFoldersFirst(a: TreeNode, b: TreeNode, same: Compare) {
    return Number(!!b.isFolder) - Number(!!a.isFolder) || same(a, b);
}

const sortByLineAndColumn: Compare = (a, b) => (a.line ?? 0) - (b.line ?? 0) || (a.column ?? 0) - (b.column ?? 0);

function rebuildIndices(): void {
    tagNodeMap.clear();
    todoNodeSet.clear();
    const caseSensitive = config.isRegexCaseSensitive();
    for (let i = 0; i < nodes.length; i++) {
        const node = nodes[i];
        if (isPathNode(node)) {
            if (node.tag) tagNodeMap.set(tagKey(node.tag, caseSensitive), node);
            if (node.subTag) {
                tagNodeMap.set(tagKey(node.subTag, caseSensitive), node);
            }
        } else if (isTodoNode(node)) {
            todoNodeSet.add(todoKey(node));
        }
    }
}

const sortByFilenameAndLine: Compare = function (a, b) {
    return sortFoldersFirst(a, b, function (a, b) {
        if (a.isRootTagNode === true && b.isRootTagNode === true) {
            const tags = config.tags();
            return tags.indexOf(a.tag ?? '') > tags.indexOf(b.tag ?? '')
                ? 1
                : tags.indexOf(b.tag ?? '') > tags.indexOf(a.tag ?? '')
                  ? -1
                  : sortByLineAndColumn(a, b);
        }
        return a.fsPath > b.fsPath ? 1 : b.fsPath > a.fsPath ? -1 : sortByLineAndColumn(a, b);
    });
};

const sortTagsOnlyViewByLabel: Compare = function (a, b) {
    return sortFoldersFirst(a, b, function (a, b) {
        return a.label > b.label ? 1 : b.label > a.label ? -1 : sortByLineAndColumn(a, b);
    });
};

const sortTagsOnlyViewByTagOrder: Compare = function (a, b) {
    return sortFoldersFirst(a, b, function (a, b) {
        const tags = config.tags();
        const indexA = tags.indexOf(a.tag ?? '');
        const indexB = tags.indexOf(b.tag ?? '');
        return indexA > indexB ? 1 : indexB > indexA ? -1 : sortByFilenameAndLine(a, b);
    });
};

function createWorkspaceRootNode(folder: vscode.WorkspaceFolder): PathNode {
    const id = buildCounter * 1000000 + nodeCounter++;
    const node: PathNode = {
        isWorkspaceNode: true,
        type: PATH,
        label: folder.uri.scheme === 'file' ? folder.name : folder.uri.authority,
        nodes: [],
        fsPath: folder.uri.scheme === 'file' ? folder.uri.fsPath : folder.uri.authority + folder.uri.fsPath,
        id: id,
        visible: true,
        isFolder: true,
    };
    return node;
}

function createPathNode(folder: string, pathElements: string[], isFolder: boolean, subTag?: string): PathNode {
    const id = buildCounter * 1000000 + nodeCounter++;
    const fsPath = pathElements.length > 0 ? path.join(folder, pathElements.join(path.sep)) : folder;

    return {
        type: PATH,
        fsPath: fsPath,
        pathElement: pathElements[pathElements.length - 1],
        label: pathElements[pathElements.length - 1],
        nodes: [],
        id: id,
        visible: true,
        isFolder: isFolder,
        subTag: subTag,
    };
}

function createFlatNode(fsPath: string, rootNode?: PathNode): PathNode {
    const id = buildCounter * 1000000 + nodeCounter++;
    const pathLabel = path.dirname(rootNode === undefined ? fsPath : path.relative(rootNode.fsPath, fsPath));

    return {
        type: PATH,
        fsPath: fsPath,
        label: path.basename(fsPath),
        pathLabel: pathLabel === '.' ? '' : '(' + pathLabel + ')',
        nodes: [],
        id: id,
        visible: true,
    };
}

function createTagNode(fsPath: string, tag: string): PathNode {
    const id = buildCounter * 1000000 + nodeCounter++;

    return {
        isRootTagNode: true,
        type: PATH,
        label: tag,
        fsPath: fsPath,
        nodes: [],
        id: id,
        tag: tag,
        visible: true,
    };
}

function createSubTagNode(subTag: string): PathNode {
    const id = buildCounter * 1000000 + nodeCounter++;

    return {
        isRootTagNode: true,
        type: PATH,
        label: subTag,
        fsPath: subTag,
        nodes: [],
        id: id,
        subTag: subTag,
        visible: true,
        isFolder: true,
    };
}

function createTodoNode(result: ScanResult): TaskNode {
    const id = buildCounter * 1000000 + nodeCounter++;
    let joined = result.scanner?.task ?? taskText(result.match, result.column - 1, result.taskEnd);
    if (result.extraLines) {
        result.extraLines.map(function (extraLine) {
            joined += '\n' + extraLine.match;
        });
    }
    const text = utils.removeBlockComments(joined, result.uri.fsPath);
    const extracted = utils.extractTag(text, result.column);
    let label = extracted.withoutTag && extracted.withoutTag.length > 0 ? extracted.withoutTag : 'line ' + result.line;

    if (config.shouldGroupByTag() !== true) {
        if (result.extraLines) {
            label = extracted.tag;
        } else {
            label = extracted.tag + ' ' + label;
        }
    }

    result.parsedTag = extracted.tag;
    const metadata = result.scanner || filterQuery.metadataOf(text);
    const tag = result.scanner?.tag || extracted.tag;
    const tagGroup = config.tagGroup(tag);

    const todo: TaskNode = {
        type: TODO,
        fsPath: result.uri.fsPath,
        uri: result.staged?.uri ?? result.uri,
        queryFile: (vscode.workspace.asRelativePath?.(result.uri, false) ?? result.uri.fsPath).replaceAll('\\', '/'),
        queryText: joined.trim(),
        label: label,
        tag: tagGroup || tag,
        subTag: extracted.subTag,
        actualTag: tag,
        line: result.line - 1,
        column: result.column,
        endColumn: result.column + joined.split('\n')[0].length,
        after: extracted.after ? extracted.after.trim() : '',
        before: extracted.before ? extracted.before.trim() : '',
        priority: metadata.priority,
        assignee: metadata.assignee,
        dueDate: metadata.dueDate,
        labels: metadata.labels,
        severity: result.scanner && result.scanner.severity ? result.scanner.severity : 'normal',
        id: id,
        visible: true,
        extraLines: [],
    };

    if (result.extraLines) {
        const commentsRemoved = text.split('\n');
        commentsRemoved.shift();
        result.extraLines.map(function (extraLine, index) {
            extraLine = { ...extraLine, match: commentsRemoved[index], staged: result.staged };
            if (extraLine.match) {
                const extraLineMatch = extraLine.match.trim();
                if (extraLineMatch && extraLineMatch !== todo.tag) {
                    const extraLineNode = createTodoNode(extraLine);
                    extraLineNode.isExtraLine = true;
                    todo.extraLines.push(extraLineNode);
                }
            }
        });
    }

    return todo;
}

export function locateWorkspaceNode(filename: string): PathNode | undefined {
    // Prefer the closest workspace folder when roots are nested.
    let best: PathNode | undefined;
    for (const node of nodes) {
        if (!isPathNode(node) || !node.isWorkspaceNode || (best && best.fsPath.length >= node.fsPath.length)) continue;
        const relative = path.relative(node.fsPath, filename);
        if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) best = node;
    }
    return best;
}

function findOrCreate(siblings: TreeNode[], matches: (node: PathNode) => boolean, create: () => PathNode) {
    const existing = siblings.find((node): node is PathNode => isPathNode(node) && matches(node));
    if (existing) return existing;
    const child = create();
    siblings.push(child);
    return child;
}

function groupedChildren(root: PathNode | undefined, tag: string, subTag?: string) {
    const siblings = root?.nodes ?? nodes;
    const field =
        config.shouldGroupByTag() && tag ? 'tag' : config.shouldGroupBySubTag() && subTag ? 'subTag' : undefined;
    const label = field === 'tag' ? tag : subTag;
    if (!field || !label) return siblings;
    const sensitive = config.isRegexCaseSensitive();
    const key = tagKey(label, sensitive);
    return findOrCreate(
        siblings,
        (node) => tagKey(node[field] ?? '', sensitive) === key,
        () => {
            const group = createPathNode(root?.fsPath ?? '', [label], true, subTag);
            group[field] = label;
            group.isRootTagNode = true;
            return group;
        }
    ).nodes;
}

function locateFlatChildNode(root: PathNode | undefined, result: ScanResult, tag: string, subTag?: string) {
    const siblings = groupedChildren(root, tag, subTag);
    const fullPath =
        result.uri.scheme === 'file' ? result.uri.fsPath : path.join(result.uri.authority, result.uri.fsPath);
    const key = subTag ? path.join(fullPath, subTag) : fullPath;
    return findOrCreate(
        siblings,
        (node) => node.fsPath === key,
        () => createFlatNode(key, root)
    );
}

function locateTreeChildNode(root: PathNode, elements: string[], tag: string, subTag?: string) {
    let siblings = groupedChildren(root, tag, subTag);
    let child = root;
    for (const [level, element] of elements.entries()) {
        child = findOrCreate(
            siblings,
            (node) => node.pathElement === element,
            () => createPathNode(root.fsPath, elements.slice(0, level + 1), level < elements.length - 1, subTag)
        );
        siblings = child.nodes;
    }
    return child;
}

function countTags(child: TreeNode, tagCounts: Record<string, number>, forStatusBar: boolean, fileFilter?: string) {
    function countTag(node: TreeNode) {
        if (isTodoNode(node)) {
            const tag = node.tag ? node.tag : 'TODO';
            if (isVisible(node) && (!fileFilter || fileFilter === node.fsPath)) {
                let hide = false;

                if (forStatusBar && config.shouldHideFromStatusBar(tag)) {
                    hide = true;
                }

                if (!forStatusBar && config.shouldHideFromActivityBar(tag)) {
                    hide = true;
                }

                if (!hide) {
                    tagCounts[tag] = tagCounts[tag] === undefined ? 1 : tagCounts[tag] + 1;
                }
            }
        }
    }

    countTag(child);

    if (child.nodes !== undefined) {
        countChildTags(child.nodes.filter(isPathNode), tagCounts, forStatusBar, fileFilter);
        child.nodes.filter(isTodoNode).map(function (node) {
            countTag(node);
        });
    }
}

function countChildTags(
    children: TreeNode[],
    tagCounts: Record<string, number>,
    forStatusBar: boolean,
    fileFilter?: string
): Record<string, number> {
    children.map(function (child) {
        return countTags(child, tagCounts, forStatusBar, fileFilter);
    });
    return tagCounts;
}

function addWorkspaceFolders() {
    if (workspaceFolders && config.shouldShowTagsOnly() === false) {
        workspaceFolders.map(function (folder) {
            nodes.push(createWorkspaceRootNode(folder));
        });
    }
}

export class TreeNodeProvider {
    _context: vscode.ExtensionContext;
    _debug: (text: string) => void;
    onTreeRefreshed: (() => void) | undefined;
    _onDidChangeTreeData: vscode.EventEmitter<TreeNode | undefined | void>;
    onDidChangeTreeData: vscode.Event<TreeNode | undefined | void>;
    nodesToGet: number;

    constructor(
        _context: vscode.ExtensionContext,
        debug: (text: string) => void,
        onTreeRefreshed: (() => void) | undefined
    ) {
        this._context = _context;
        this._debug = debug;
        this.onTreeRefreshed = onTreeRefreshed;

        this._onDidChangeTreeData = new vscode.EventEmitter();
        this.onDidChangeTreeData = this._onDidChangeTreeData.event;

        this.nodesToGet = 0;

        buildCounter = _context.workspaceState.get('buildCounter', 1);
        expandedNodes = _context.workspaceState.get('expandedNodes', {});
    }

    dispose() {
        this._onDidChangeTreeData.dispose();
    }

    getChildren(node?: TreeNode): TreeNode[] {
        if (node === undefined) {
            let result: TreeNode[] = [];

            const availableNodes = nodes.filter(function (node) {
                return node.nodes === undefined || node.nodes.length > 0;
            });
            const rootNodes = availableNodes.filter(isVisible);
            if (rootNodes.length > 0) {
                result = rootNodes;

                this.nodesToGet = result.length;
            }

            const filterStatusNode: TreeNode = {
                id: -1,
                type: 'status',
                visible: true,
                fsPath: '',
                label: '',
                notExported: true,
                isStatusNode: true,
            };
            const includeGlobs = utils.toGlobArray(this._context.workspaceState.get('includeGlobs'));
            const excludeGlobs = utils.toGlobArray(this._context.workspaceState.get('excludeGlobs'));
            let totalFilters = includeGlobs.length + excludeGlobs.length;
            let tooltip = '';

            if (currentFilter) {
                tooltip += 'Tree Filter: "' + currentFilter + '"\n';
                totalFilters++;
            }

            if (includeGlobs.length + excludeGlobs.length > 0) {
                includeGlobs.map(function (glob) {
                    tooltip += 'Include: ' + glob + '\n';
                });
                excludeGlobs.map(function (glob) {
                    tooltip += 'Exclude: ' + glob + '\n';
                });
            }

            if (totalFilters > 0) {
                filterStatusNode.label = totalFilters + ' filter' + (totalFilters === 1 ? '' : 's') + ' active';
                filterStatusNode.tooltip = tooltip + '\nRight click for filter options';
                filterStatusNode.icon = 'filter';
            }

            if (result.length === 0) {
                if (filterStatusNode.label !== '') {
                    filterStatusNode.label += ', ';
                }
                filterStatusNode.label += 'Nothing found';
                filterStatusNode.icon = 'issues';

                filterStatusNode.empty = availableNodes.length === 0;
            }

            if (filterStatusNode.label !== '') {
                result.unshift(filterStatusNode);
            }

            if (config.shouldShowScanModeInTree()) {
                let scanMode = config.scanMode();
                if (scanMode === 'workspace') {
                    scanMode += ' and open files';
                }
                const scanModeNode: TreeNode = {
                    id: -2,
                    type: 'status',
                    visible: true,
                    fsPath: '',
                    label: 'Scan mode: ' + scanMode,
                    notExported: true,
                    isStatusNode: true,
                    icon: 'search',
                };
                result.unshift(scanModeNode);
            }

            const compacted: TreeNode[] = [];
            result.map(function (child) {
                if (child.isRootTagNode === true && child.nodes?.length === 1) {
                    compacted.push(child.nodes[0]);
                } else {
                    compacted.push(child);
                }
            });

            return compacted;
        } else if (isPathNode(node)) {
            if (config.shouldCompactFolders() && node.tag === undefined) {
                while (
                    node.nodes &&
                    node.nodes.length === 1 &&
                    node.nodes[0].nodes &&
                    node.nodes[0].nodes.length > 0 &&
                    node.nodes[0].isFolder
                ) {
                    node = node.nodes[0];
                }
            }

            if (node.nodes && node.nodes.length > 0) {
                return node.nodes.filter(isVisible);
            }
        } else if (isTodoNode(node)) {
            if (node.extraLines && node.extraLines.length > 0) {
                return node.extraLines.filter(isVisible);
            }
        }
        return [];
    }

    getParent(node: TreeNode): TreeNode | undefined {
        return node.parent;
    }

    getTreeItem(node: TreeNode): vscode.TreeItem {
        const treeItem = new vscode.TreeItem(node.label + (node.pathLabel ? ' ' + node.pathLabel : ''));
        treeItem.id = String(node.id);

        treeItem.collapsibleState = vscode.TreeItemCollapsibleState.None;

        if (node.fsPath) {
            if (config.showBadges() && !node.tag && !node.subTag) {
                treeItem.resourceUri = vscode.Uri.file(node.fsPath);
            }

            if (isTodoNode(node)) {
                treeItem.tooltip = utils.formatLabel(config.tooltipFormat(), node);
            } else {
                treeItem.tooltip = node.fsPath;
            }

            if (isPathNode(node)) {
                if (config.shouldCompactFolders() && node.tag === undefined) {
                    let parent = node;
                    while (parent.nodes.length === 1) {
                        const child: TreeNode = parent.nodes[0];
                        if (!isPathNode(child) || !child.isFolder || !child.nodes.length) break;
                        treeItem.label += '/' + child.label;
                        parent = child;
                    }
                }

                if (expandedNodes[node.fsPath] !== undefined) {
                    treeItem.collapsibleState =
                        expandedNodes[node.fsPath] === true
                            ? vscode.TreeItemCollapsibleState.Expanded
                            : vscode.TreeItemCollapsibleState.Collapsed;
                } else {
                    treeItem.collapsibleState = config.shouldExpand()
                        ? vscode.TreeItemCollapsibleState.Expanded
                        : vscode.TreeItemCollapsibleState.Collapsed;
                }

                if (treeItem.collapsibleState === vscode.TreeItemCollapsibleState.Expanded) {
                    this.nodesToGet += node.nodes.filter(isVisible).length;
                }

                if (node.tag) {
                    treeItem.iconPath = icons.getIcon(this._context, node.tag ? node.tag : node.label, this._debug);
                } else if (node.isWorkspaceNode) {
                    treeItem.iconPath = new vscode.ThemeIcon('window');
                } else if (node.isFolder) {
                    treeItem.iconPath = vscode.ThemeIcon.Folder;
                } else {
                    treeItem.iconPath = vscode.ThemeIcon.File;
                }

                if (node.subTag !== undefined) {
                    let url = config.subTagClickUrl();

                    if (url.trim() !== '') {
                        url = utils.formatLabel(url, node);
                        treeItem.command = {
                            title: 'Open link',
                            command: 'todo-tree.openUrl',
                            arguments: [url],
                        };
                        treeItem.tooltip = 'Click to open ' + url;
                    }
                }
            } else if (isTodoNode(node)) {
                if (node.extraLines && node.extraLines.length > 0) {
                    treeItem.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
                }

                if (
                    config.shouldHideIconsWhenGroupedByTag() !== true ||
                    (config.shouldGroupByTag() !== true && config.shouldGroupBySubTag() !== true)
                ) {
                    if (node.isExtraLine !== true) {
                        treeItem.iconPath = icons.getIcon(this._context, node.tag ? node.tag : node.label, this._debug);
                    } else {
                        treeItem.iconPath = 'no-icon';
                    }
                }

                const format = config.labelFormat();
                if (format !== '' && (node.extraLines === undefined || node.extraLines.length === 0)) {
                    treeItem.label = utils.formatLabel(format, node) + (node.pathLabel ? ' ' + node.pathLabel : '');
                }

                const revealBehaviour = vscode.workspace.getConfiguration('todo-tree.general').get('revealBehaviour');

                let todoSelection;
                if (revealBehaviour === 'end of todo') {
                    const todoEnd = new vscode.Position(node.line, node.endColumn - 1);
                    todoSelection = new vscode.Selection(todoEnd, todoEnd);
                } else if (revealBehaviour === 'start of line') {
                    const lineStart = new vscode.Position(node.line, 0);
                    todoSelection = new vscode.Selection(lineStart, lineStart);
                } else if (revealBehaviour === 'start of todo') {
                    const todoStart = new vscode.Position(node.line, node.column - 1);
                    todoSelection = new vscode.Selection(todoStart, todoStart);
                }

                treeItem.command = {
                    title: 'Open task',
                    command: 'todo-tree.revealInFile',
                    arguments: [node.uri ? node.uri : vscode.Uri.file(node.fsPath), { selection: todoSelection }],
                };
            }
        } else {
            treeItem.description = node.label;
            treeItem.label = '';
            treeItem.tooltip = node.tooltip;
            treeItem.iconPath = new vscode.ThemeIcon(node.icon ?? 'info');
        }

        if (config.shouldShowCounts() && isPathNode(node)) {
            const tagCounts: Record<string, number> = {};
            countTags(node, tagCounts, false);
            const total = Object.values(tagCounts).reduce(function (a: number, b: number) {
                return a + b;
            }, 0);
            treeItem.description = total.toString();
        }

        if (node.isFolder === true) {
            treeItem.contextValue = 'folder';
        } else if (
            !node.isRootTagNode &&
            !node.isWorkspaceNode &&
            !node.isStatusNode &&
            node.type !== TODO &&
            node.subTag === undefined
        ) {
            treeItem.contextValue = 'file';
        }

        if (node.subTag !== undefined) {
            treeHasSubTags = true;
        }

        if (!node.isStatusNode) {
            this.nodesToGet--;
        }

        if (this.nodesToGet === 0 && this.onTreeRefreshed) {
            this.onTreeRefreshed();
        }

        return treeItem;
    }

    // Build the replacement synchronously. Restore the previous tree and lookup tables
    // if a caller-provided regex or grouping rule fails while materializing a result.
    replaceSnapshot(
        folders: readonly vscode.WorkspaceFolder[] | undefined,
        index: ResultIndex,
        filter: string | undefined
    ) {
        const previous = { nodes, workspaceFolders, currentFilter, nodeCounter, buildCounter };
        try {
            this.clear(folders);
            this.rebuild();
            index.addToTree(this);
            this.filter(filter);
            this.sort();
        } catch (error) {
            ({ nodes, workspaceFolders, currentFilter, nodeCounter, buildCounter } = previous);
            rebuildIndices();
            index.markAsNotAdded();
            throw error;
        }
    }

    clear(folders: readonly vscode.WorkspaceFolder[] | undefined): void {
        nodes = [];
        tagNodeMap.clear();
        todoNodeSet.clear();

        workspaceFolders = folders;

        addWorkspaceFolders();
    }

    rebuild() {
        buildCounter = (buildCounter + 1) % 100;
    }

    refresh() {
        treeHasSubTags = false;

        this.sort();

        this._onDidChangeTreeData.fire();
    }

    filter(
        text: string | undefined,
        children?: TreeNode[],
        matcher = filterQuery.createMatcher(text, config.showFilterCaseSensitive())
    ): void {
        if (children === undefined) {
            currentFilter = text;
            children = nodes;
        }
        children.forEach((child) => {
            if (child.type === TODO) {
                child.visible =
                    !text ||
                    matcher({
                        ...child,
                        fsPath: child.queryFile ?? child.fsPath,
                        label: child.queryText ?? child.label,
                        before: undefined,
                        after: undefined,
                    });
            }

            if (child.nodes !== undefined) {
                this.filter(text, child.nodes, matcher);
            }
            if (child.extraLines !== undefined) {
                this.filter(text, child.extraLines, matcher);
            }
            if ((child.nodes && child.nodes.length > 0) || (child.extraLines && child.extraLines.length > 0)) {
                const visibleNodes = child.nodes ? child.nodes.filter(isVisible).length : 0;
                const visibleExtraLines = child.extraLines ? child.extraLines.filter(isVisible).length : 0;
                child.visible = visibleNodes + visibleExtraLines > 0;
            }
        });
    }

    clearTreeFilter(children?: TreeNode[]): void {
        currentFilter = undefined;

        if (children === undefined) {
            children = nodes;
        }
        children.forEach((child) => {
            child.visible = true;
            if (child.nodes !== undefined) {
                this.clearTreeFilter(child.nodes);
            }
            if (child.extraLines !== undefined) {
                this.clearTreeFilter(child.extraLines);
            }
        }, this);
    }

    add(result: ScanResult): void {
        if (nodes.length === 0) {
            addWorkspaceFolders();
        }

        const fullPath =
            result.uri.scheme === 'file' ? result.uri.fsPath : path.join(result.uri.authority, result.uri.fsPath);

        const rootNode = locateWorkspaceNode(fullPath);
        const todoNode = createTodoNode(result);

        if (config.shouldHideFromTree(todoNode.tag ? todoNode.tag : todoNode.label)) {
            todoNode.hidden = true;
        }
        let childNode: PathNode | undefined;

        const tagPath = todoNode.subTag ? todoNode.tag + ' (' + todoNode.subTag + ')' : todoNode.tag;
        const caseSensitive = config.isRegexCaseSensitive();

        if (config.shouldShowTagsOnly()) {
            if (config.shouldGroupByTag()) {
                if (todoNode.tag) {
                    childNode = tagNodeMap.get(tagKey(tagPath, caseSensitive));
                    if (childNode === undefined) {
                        childNode = createTagNode(todoNode.fsPath, tagPath);
                        nodes.push(childNode);
                        tagNodeMap.set(tagKey(tagPath, caseSensitive), childNode);
                    }
                } else if (!todoNodeSet.has(todoKey(todoNode))) {
                    nodes.push(todoNode);
                    todoNodeSet.add(todoKey(todoNode));
                }
            } else if (config.shouldGroupBySubTag()) {
                if (todoNode.subTag) {
                    childNode = tagNodeMap.get(tagKey(todoNode.subTag, caseSensitive));
                    if (childNode === undefined) {
                        childNode = createSubTagNode(todoNode.subTag);
                        nodes.unshift(childNode);
                        tagNodeMap.set(tagKey(todoNode.subTag, caseSensitive), childNode);
                    }
                } else if (!todoNodeSet.has(todoKey(todoNode))) {
                    nodes.push(todoNode);
                    todoNodeSet.add(todoKey(todoNode));
                }
            } else {
                if (!todoNodeSet.has(todoKey(todoNode))) {
                    nodes.push(todoNode);
                    todoNodeSet.add(todoKey(todoNode));
                }
            }
        } else if (config.shouldFlatten() || rootNode === undefined) {
            childNode = locateFlatChildNode(rootNode, result, todoNode.tag, todoNode.subTag);
        } else if (rootNode) {
            const relativePath = path.relative(rootNode.fsPath, fullPath);
            let pathElements: string[] = [];
            if (relativePath !== '') {
                pathElements = relativePath.split(path.sep);
            }
            if (todoNode.subTag) {
                if (config.shouldGroupBySubTag() !== true) {
                    pathElements.push(todoNode.subTag);
                }
            }
            childNode = locateTreeChildNode(rootNode, pathElements, todoNode.tag, todoNode.subTag);
        }

        if (childNode) {
            childNode.expanded = result.expanded;

            if (!childNode.nodes.some((node) => isTodoNode(node) && todoKey(node) === todoKey(todoNode))) {
                todoNode.parent = childNode;
                childNode.nodes.push(todoNode);
                childNode.showCount = true;
            }
        }
    }

    // Prune in one post-order traversal, preserving siblings even inside grouped views.
    removeFile(uri: vscode.Uri, keepExpansion = false) {
        const fullPath = uri.scheme === 'file' ? uri.fsPath : path.join(uri.authority, uri.fsPath);
        let changed = false;
        const keep = (node: TreeNode): boolean => {
            if (isTodoNode(node))
                return node.uri && uri.scheme !== 'file'
                    ? node.uri.toString() !== uri.toString()
                    : node.uri?.scheme !== 'file' || node.fsPath !== fullPath;
            if (!isPathNode(node)) return true;
            node.nodes = node.nodes.filter(keep);
            if (node.isWorkspaceNode || node.nodes.length > 0) return true;
            if (!keepExpansion && Object.hasOwn(expandedNodes, node.fsPath)) {
                delete expandedNodes[node.fsPath];
                changed = true;
            }
            return false;
        };
        nodes = nodes.filter(keep);
        if (changed) void this._context.workspaceState.update('expandedNodes', expandedNodes);
        rebuildIndices();
    }

    getElement(filename: string, found: (node: TreeNode) => void, children?: TreeNode[]): void {
        if (children === undefined) {
            children = nodes;
        }
        children.forEach((child) => {
            if (child.fsPath === filename) {
                found(child);
            } else if (child.nodes !== undefined) {
                return this.getElement(filename, found, child.nodes);
            }
        }, this);
    }

    setExpanded(path: string, expanded: boolean): void {
        expandedNodes[path] = expanded;
        this._context.workspaceState.update('expandedNodes', expandedNodes);
    }

    clearExpansionState() {
        expandedNodes = {};
        this._context.workspaceState.update('expandedNodes', expandedNodes);
    }

    getTagCountsForStatusBar(fileFilter?: string): Record<string, number> {
        const tagCounts = {};
        return countChildTags(nodes, tagCounts, true, fileFilter);
    }

    getTagCountsForActivityBar() {
        const tagCounts = {};
        return countChildTags(nodes, tagCounts, false);
    }

    exportChildren(parent: ExportNode, children: TreeNode[]): ExportNode {
        const lines = new Set<string>(),
            collisions = new Set<string>();
        for (const child of children)
            if (isTodoNode(child) && !child.notExported) {
                const key = child.fsPath + '#' + child.line;
                if (lines.has(key)) collisions.add(key);
                lines.add(key);
            }
        children.forEach((child) => {
            if (isPathNode(child)) {
                const key = exportKey(parent, child.label, child.fsPath);
                parent[key] = this.exportChildren(Object.create(null), this.getChildren(child));
            } else if (isTodoNode(child) && !child.notExported) {
                const format = config.labelFormat();
                let itemLabel = 'line ' + (child.line + 1);
                if (config.shouldShowTagsOnly() === true) {
                    itemLabel = child.fsPath + ' ' + itemLabel;
                }
                const detail = 'column ' + child.column + (child.uri?.fragment ? ' #' + child.uri.fragment : '');
                if (collisions.has(child.fsPath + '#' + child.line)) itemLabel += ' (' + detail + ')';
                parent[exportKey(parent, itemLabel, detail)] =
                    format !== ''
                        ? utils.formatLabel(format, child) + (child.pathLabel ? ' ' + child.pathLabel : '')
                        : child.label;
            }
        }, this);
        return parent;
    }

    exportTree() {
        let exported: ExportNode = Object.create(null);
        const children = this.getChildren();
        exported = this.exportChildren(exported, children);
        return exported;
    }

    getFirstNode() {
        const availableNodes = nodes.filter(function (node) {
            return node.nodes === undefined || node.nodes.length > 0;
        });
        const rootNodes = availableNodes.filter(isVisible);
        if (rootNodes.length > 0) {
            return rootNodes[0];
        }
        return undefined;
    }

    hasSubTags() {
        return treeHasSubTags;
    }

    sort(children?: TreeNode[]): void {
        if (config.shouldSortTree()) {
            if (children === undefined) {
                children = nodes;
            }
            children.forEach((child) => {
                if (child.nodes !== undefined) {
                    this.sort(child.nodes);
                }
            }, this);

            if (config.shouldShowTagsOnly()) {
                if (config.shouldSortTagsOnlyViewAlphabetically()) {
                    children.sort(sortTagsOnlyViewByLabel);
                } else {
                    children.sort(sortTagsOnlyViewByTagOrder);
                }
            } else {
                children.sort(sortByFilenameAndLine);
            }
        }
    }
}
