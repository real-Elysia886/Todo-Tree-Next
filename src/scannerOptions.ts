import { nativeMarkdown } from '../core/pattern';
import * as fs from 'node:fs';
import * as path from 'node:path';
export interface ScannerOptions {
    unquotedRegex: string;
    caseSensitive?: boolean;
    tags?: string[];
    globs?: string[];
    includeHiddenFiles?: boolean;
    maxFileSize?: number;
    multiline?: boolean;
    outputChannel?: { appendLine(text: string): void };
}

export interface ExtensionContextLike {
    extensionPath?: string;
    storageUri?: { fsPath: string };
}

export interface ScannerConfigPayload {
    regex: string;
    case_sensitive: boolean;
    tags: string[];
    include_globs: string[];
    exclude_globs: string[];
    include_hidden_files: boolean;
    max_file_size: number;
    native_markdown: boolean;
}

function executableName(): string {
    return process.platform === 'win32' ? 'todo-scanner.exe' : 'todo-scanner';
}

function candidatePaths(context: ExtensionContextLike): string[] {
    const exe = executableName();
    const extensionRoot = context.extensionPath || path.join(__dirname, '..');

    return [
        path.join(extensionRoot, 'scanner', 'target', 'release', exe),
        path.join(extensionRoot, 'scanner', 'target', 'debug', exe),
        path.join(extensionRoot, 'dist', 'bin', exe),
    ];
}

function configuredScannerPath(): string | undefined {
    try {
        const configured = require('vscode').workspace.getConfiguration('todo-tree.scanner').get('path', '');
        if (configured && fs.existsSync(configured)) {
            return configured;
        }
    } catch {
        // Outside VS Code, tests and scripts use the bundled candidate paths.
    }

    return undefined;
}

export function getScannerPath(context: ExtensionContextLike): string | undefined {
    return configuredScannerPath() || candidatePaths(context).find(fs.existsSync);
}

function splitGlobs(globs?: string[]): { includeGlobs: string[]; excludeGlobs: string[] } {
    const result = { includeGlobs: [] as string[], excludeGlobs: [] as string[] };
    (globs || []).forEach((glob) => {
        if (glob.indexOf('!') === 0) {
            result.excludeGlobs.push(glob.substring(1));
        } else {
            result.includeGlobs.push(glob);
        }
    });
    return result;
}

export function scannerConfigFromOptions(options: ScannerOptions): ScannerConfigPayload {
    const globs = splitGlobs(options.globs);
    return {
        regex: options.unquotedRegex,
        case_sensitive: options.caseSensitive !== false,
        tags: options.tags || [],
        include_globs: globs.includeGlobs,
        exclude_globs: globs.excludeGlobs,
        include_hidden_files: options.includeHiddenFiles === true,
        max_file_size: options.maxFileSize || 1024 * 1024,
        native_markdown: nativeMarkdown(options.tags ?? []),
    };
}
