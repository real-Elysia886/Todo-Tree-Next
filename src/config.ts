import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import * as attributes from './attributes';

let context: vscode.ExtensionContext;
let tagGroupLookup: Record<string, string> = {};
let configCache: Record<string, vscode.WorkspaceConfiguration> = {};

function getConfig(section: string): vscode.WorkspaceConfiguration {
    if (!configCache[section]) {
        configCache[section] = vscode.workspace.getConfiguration(section);
    }
    return configCache[section];
}

export function clearCache(): void {
    configCache = {};
}

export function init(c: vscode.ExtensionContext): void {
    context = c;
    refreshTagGroupLookup(false);
}

export function shouldGroupByTag(): boolean {
    return context.workspaceState.get('groupedByTag', getConfig('todo-tree.tree').get('groupedByTag', false));
}

export function shouldGroupBySubTag(): boolean {
    return context.workspaceState.get('groupedBySubTag', getConfig('todo-tree.tree').get('groupedBySubTag', false));
}

export function shouldExpand(): boolean {
    return context.workspaceState.get('expanded', getConfig('todo-tree.tree').get('expanded', false));
}

export function shouldFlatten(): boolean {
    return context.workspaceState.get('flat', getConfig('todo-tree.tree').get('flat', false));
}

export function shouldShowTagsOnly(): boolean {
    return context.workspaceState.get('tagsOnly', getConfig('todo-tree.tree').get('tagsOnly', false));
}

export function shouldShowCounts(): boolean {
    return getConfig('todo-tree.tree').get('showCountsInTree', false);
}

export function shouldHideIconsWhenGroupedByTag(): boolean {
    return getConfig('todo-tree.tree').get('hideIconsWhenGroupedByTag', false);
}

export function showFilterCaseSensitive(): boolean {
    return getConfig('todo-tree.tree').get('filterCaseSensitive', false);
}

export function isRegexCaseSensitive(): boolean {
    return getConfig('todo-tree.regex').get('regexCaseSensitive', true);
}

export function showBadges(): boolean {
    return getConfig('todo-tree.tree').get('showBadges', false);
}

export function regex(): { tags: string[]; regex: string; caseSensitive: boolean; multiLine: boolean } {
    return {
        tags: tags(),
        regex: getConfig('todo-tree.regex').get<string>('regex', ''),
        caseSensitive: getConfig('todo-tree.regex').get<boolean>('regexCaseSensitive', true),
        multiLine: getConfig('todo-tree.regex').get<boolean>('enableMultiLine', false),
    };
}

export function subTagRegex(): string {
    return getConfig('todo-tree.regex').get<string>('subTagRegex', '');
}

export function ripgrepPath(): string {
    const executable = process.platform === 'win32' ? 'rg.exe' : 'rg';
    const configured = getConfig('todo-tree.ripgrep').get<string>('ripgrep');
    if (configured && fs.existsSync(configured)) return configured;
    for (const modules of ['node_modules.asar.unpacked', 'node_modules']) {
        for (const bin of [
            path.join('@vscode', 'ripgrep-universal', 'bin', process.platform + '-' + process.arch),
            '@vscode/ripgrep/bin',
            'vscode-ripgrep/bin',
        ]) {
            const candidate = path.join(vscode.env.appRoot, modules, bin, executable);
            if (fs.existsSync(candidate)) return candidate;
        }
    }
    return '';
}

export function tags(): string[] {
    const tags = getConfig('todo-tree.general').get<string[]>('tags', []);
    return tags.length > 0 ? tags : ['TODO'];
}

export function shouldSortTagsOnlyViewAlphabetically(): boolean {
    return getConfig('todo-tree.tree').get<boolean>('sortTagsOnlyViewAlphabetically', false);
}

export function labelFormat(): string {
    return getConfig('todo-tree.tree').get<string>('labelFormat', '');
}

export function tooltipFormat(): string {
    return getConfig('todo-tree.tree').get<string>('tooltipFormat', '');
}

export function clickingStatusBarShouldRevealTree(): boolean {
    return getConfig('todo-tree.general').get<string>('statusBarClickBehaviour') === 'reveal';
}

export function clickingStatusBarShouldToggleHighlights(): boolean {
    return getConfig('todo-tree.general').get<string>('statusBarClickBehaviour') === 'toggle highlights';
}

export function isValidScheme(uri: vscode.Uri): boolean {
    if (uri && ['todo-tree-report', 'todo-tree-index', 'todotree-export'].includes(uri.scheme)) return false;
    const schemes = getConfig('todo-tree.general').get<string[]>('schemes', []);
    return !!(uri && uri.scheme && schemes && schemes.length && schemes.indexOf(uri.scheme) !== -1);
}

export function shouldUseBuiltInFileExcludes(): boolean {
    const useBuiltInExcludes = getConfig('todo-tree.filtering').get<string>('useBuiltInExcludes');
    return (
        useBuiltInExcludes === 'file excludes' ||
        useBuiltInExcludes === 'file exclude' ||
        useBuiltInExcludes === 'file and search excludes'
    );
}

export function shouldUseBuiltInSearchExcludes(): boolean {
    const useBuiltInExcludes = getConfig('todo-tree.filtering').get<string>('useBuiltInExcludes');
    return useBuiltInExcludes === 'search excludes' || useBuiltInExcludes === 'file and search excludes';
}

export function shouldIgnoreGitSubmodules(): boolean {
    return getConfig('todo-tree.filtering').get<boolean>('ignoreGitSubmodules', false);
}

export function refreshTagGroupLookup(validate = true): void {
    const groups = getConfig('todo-tree.general').get<Record<string, string[]>>('tagGroups', {});
    const lookup: Record<string, string> = Object.create(null);
    if (
        !groups ||
        typeof groups !== 'object' ||
        Array.isArray(groups) ||
        Object.values(groups).some((tags) => !Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string'))
    ) {
        if (validate)
            throw new Error('Invalid todo-tree.general.tagGroups. Each group requires an array of tag names.');
        return;
    }
    for (const [group, tags] of Object.entries(groups)) for (const tag of tags) lookup[tag] = group;
    tagGroupLookup = lookup;
}

export function tagGroup(tag: string): string | undefined {
    return tagGroupLookup[tag];
}

export function shouldCompactFolders(): boolean {
    return !!(
        getConfig('explorer').get<boolean>('compactFolders') &&
        getConfig('todo-tree.tree').get<boolean>('disableCompactFolders') !== true
    );
}

export function shouldHideFromTree(tag: string): boolean {
    return attributes.getAttribute(tag, 'hideFromTree', false);
}

export function shouldHideFromStatusBar(tag: string): boolean {
    return attributes.getAttribute(tag, 'hideFromStatusBar', false);
}

export function shouldHideFromActivityBar(tag: string): boolean {
    return attributes.getAttribute(tag, 'hideFromActivityBar', false);
}

export function shouldSortTree(): boolean {
    return getConfig('todo-tree.tree').get<boolean>('sort', true);
}

export function scanMode(): string {
    return getConfig('todo-tree.tree').get<string>('scanMode', 'workspace');
}

export function shouldShowScanModeInTree(): boolean {
    return getConfig('todo-tree.tree').get<boolean>('showCurrentScanMode', false);
}

export function shouldUseColourScheme(): boolean {
    return getConfig('todo-tree.highlights').get<boolean>('useColourScheme', false);
}

export function foregroundColourScheme(): string[] {
    return getConfig('todo-tree.highlights').get<string[]>('foregroundColourScheme', []);
}

export function backgroundColourScheme(): string[] {
    return getConfig('todo-tree.highlights').get<string[]>('backgroundColourScheme', []);
}

export function defaultHighlight(): Record<string, unknown> {
    return getConfig('todo-tree.highlights').get<Record<string, unknown>>('defaultHighlight', {});
}

export function customHighlight(): Record<string, Record<string, unknown>> {
    return getConfig('todo-tree.highlights').get<Record<string, Record<string, unknown>>>('customHighlight', {});
}

export function subTagClickUrl(): string {
    return getConfig('todo-tree.tree').get<string>('subTagClickUrl', '');
}

export function shouldShowIconsInsteadOfTagsInStatusBar(): boolean {
    return getConfig('todo-tree.general').get<boolean>('showIconsInsteadOfTagsInStatusBar', false);
}

export function shouldShowActivityBarBadge(): boolean {
    return getConfig('todo-tree.general').get<boolean>('showActivityBarBadge', false);
}
