import * as path from 'node:path';
import * as vscode from 'vscode';
import { readBlobs, stagedBlobs } from './gitIndex';
import type { ScanSession } from './searchResults';
import { changedFiles } from './gitFiles';
import { scanBuffer } from './bufferScanner';
import { ResultIndex, SearchResult } from './searchResults';

interface GitScan {
    roots: string[];
    staged: boolean;
    current(): boolean;
    included(uri: vscode.Uri): boolean;
    scanFile(filename: string, root: string): Promise<SearchResult[]>;
    regex(): RegExp;
    maxFileSize: number;
}

export async function scanGitFiles(options: GitScan) {
    const index = new ResultIndex();
    let count = 0;
    for (const root of options.roots) {
        if (!options.current()) break;
        if (options.staged) {
            const toUri = (name: string) => vscode.Uri.file(path.resolve(root, name));
            const refs = await stagedBlobs(root, options.maxFileSize, (name) => options.included(toUri(name)));
            count += refs.length;
            for await (const { ref, text } of readBlobs(root, refs, options.current)) {
                const uri = toUri(ref.file);
                const staged = { uri: uri.with({ scheme: 'todo-tree-index', query: ref.oid }), root, ref };
                const matches = scanBuffer(uri, text, options.regex());
                for (const match of matches) match.staged = staged;
                index.replace(uri, matches);
            }
        } else {
            const files = (await changedFiles([root])).filter((file) => options.included(vscode.Uri.file(file)));
            count += files.length;
            // Respect cancellation between small batches, with stable insertion order.
            for (let i = 0; i < files.length && options.current(); i += 4) {
                const batch = files.slice(i, i + 4);
                const groups = await Promise.all(batch.map((file) => options.scanFile(file, root)));
                groups.forEach((group, j) => index.replace(vscode.Uri.file(batch[j]), group));
            }
        }
    }
    return { index, count };
}

export function getGitRoots(getRootFolders: () => string[] | undefined): string[] {
    const roots = getRootFolders();
    return roots?.length
        ? roots
        : (vscode.workspace.workspaceFolders ?? [])
              .filter((folder) => folder.uri.scheme === 'file')
              .map((folder) => folder.uri.fsPath);
}

export function getRootForFile(filename: string, getRootFolders: () => string[] | undefined) {
    return (
        getGitRoots(getRootFolders)
            .sort((a, b) => b.length - a.length)
            .find((root) => {
                const relative = path.relative(root, filename);
                return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
            }) ?? path.dirname(filename)
    );
}

/** Staged locations refer to immutable blobs, even with later edits or a deleted working copy. */
export function registerIndexProvider(session: ScanSession) {
    return vscode.workspace.registerTextDocumentContentProvider('todo-tree-index', {
        async provideTextDocumentContent(uri, token) {
            if (vscode.workspace.isTrusted && session.scope === 'staged') {
                const key = uri.toString();
                for (const { staged } of session.index.values()) {
                    if (staged?.uri.toString() !== key) continue;
                    for await (const { text } of readBlobs(
                        staged.root,
                        [staged.ref],
                        () => !token.isCancellationRequested
                    ))
                        return text;
                    break;
                }
            }
            throw new Error('Todo Tree: refresh staged files to reopen this snapshot.');
        },
    });
}
