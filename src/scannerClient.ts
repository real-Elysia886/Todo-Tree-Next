import { AgentContext, ScanOutput, toMatch } from './types';
import { daemonConnector } from './daemonConnector';
import { ScannerOptions, ExtensionContextLike, getScannerPath as scannerPath } from './scannerOptions';
import * as vscode from 'vscode';

function scannerMode(): string {
    return vscode.workspace.getConfiguration('todo-tree.scanner').get('engine', 'auto');
}

export function isRustRequired(): boolean {
    return scannerMode() === 'rust';
}

export function unavailableReason(context: ExtensionContextLike, options: ScannerOptions): string | undefined {
    if (options.multiline === true) {
        return 'the Rust scanner does not support multiline regular expressions';
    }

    if (scannerPath(context) === undefined) {
        return 'todo-scanner executable not found';
    }

    return undefined;
}

export function enabled(context: ExtensionContextLike, options: ScannerOptions): boolean {
    const mode = scannerMode();
    if (mode === 'ripgrep') {
        return false;
    }

    return unavailableReason(context, options) === undefined;
}

export async function scanWorkspace(context: ExtensionContextLike, root: string, options: ScannerOptions) {
    const output = await daemonConnector.request<ScanOutput>(context, options, root, 'scan-workspace', {});
    options.outputChannel?.appendLine(
        `Todo Tree Daemon: ${output.total_items} tasks in ${output.scanned_files} files, ${output.elapsed_ms}ms`
    );
    return output.items.map(toMatch);
}

export async function scanFile(context: ExtensionContextLike, root: string, filename: string, options: ScannerOptions) {
    const output = await daemonConnector.request<ScanOutput>(context, options, root, 'scan-file', { file: filename });
    return output.items.map(toMatch);
}

export function getAgentContext(context: ExtensionContextLike, root: string, options: ScannerOptions) {
    return daemonConnector.request<AgentContext>(context, options, root, 'agent-context', {});
}

export function kill() {
    daemonConnector.cleanup();
}
