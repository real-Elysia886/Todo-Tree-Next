import { expandTags, nativeMarkdown } from '../../core/pattern.js';
import * as child_process from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AgentContext, ScanOutput, ScannerMatch, toMatch } from './types.js';
import { ScannerConfig } from './config.js';

const currentProcesses = new Set<child_process.ChildProcess>();

interface ScannerConfigFile {
    path: string;
    cleanup(): void;
}

function writeConfig(config: ScannerConfig): ScannerConfigFile {
    const storagePath = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-tree-scanner-'));
    const configPath = path.join(storagePath, 'config.json');
    const scannerConfig = {
        regex: expandTags(config.regex, config.tags),
        case_sensitive: config.caseSensitive,
        tags: config.tags,
        include_globs: config.includeGlobs || [],
        exclude_globs: config.excludeGlobs || [],
        include_hidden_files: config.includeHiddenFiles,
        max_file_size: config.maxFileSize,
        native_markdown: nativeMarkdown(config.tags),
    };
    fs.writeFileSync(configPath, JSON.stringify(scannerConfig), 'utf8');
    return {
        path: configPath,
        cleanup(): void {
            fs.rmSync(storagePath, { recursive: true, force: true });
        },
    };
}

function execScanner<T>(scannerPath: string, command: string, args: string[]): Promise<T> {
    return new Promise((resolve, reject) => {
        if (!scannerPath) {
            reject(new Error('todo-scanner executable not found. Set TODO_TREE_SCANNER_PATH to a built scanner.'));
            return;
        }

        const fullArgs = [command].concat(args);
        const scannerProcess = child_process.execFile(
            scannerPath,
            fullArgs,
            { windowsHide: true, timeout: 120_000, maxBuffer: 50 * 1024 * 1024 },
            (error, stdout, stderr) => {
                currentProcesses.delete(scannerProcess);
                if (error) {
                    (error as Error & { stderr?: string }).stderr = stderr;
                    reject(error);
                    return;
                }
                try {
                    resolve(JSON.parse(stdout) as T);
                } catch (parseError) {
                    (parseError as Error & { stderr?: string }).stderr = stderr;
                    reject(parseError);
                }
            }
        );
        currentProcesses.add(scannerProcess);
    });
}

function runScannerWithConfig<T>(config: ScannerConfig, command: string, args: string[]): Promise<T> {
    const configFile = writeConfig(config);
    return execScanner<T>(config.scannerPath, command, args.concat(['--config', configFile.path])).finally(() => {
        configFile.cleanup();
    });
}

export async function scanWorkspace(
    root: string,
    config: ScannerConfig,
    include?: (match: ScannerMatch, relativeFile: string) => boolean
): Promise<ScannerMatch[]> {
    const output = await runScannerWithConfig<ScanOutput>(config, 'scan-workspace', ['--root', root]);
    const matches = output.items.map(toMatch);
    // Rust canonicalizes both paths. Mixing its long paths with a Windows 8.3
    // launch directory would expose parent directories to path filters.
    return include
        ? matches.filter((match) =>
              include(match, path.relative(output.workspace, match.fsPath).split(path.sep).join('/'))
          )
        : matches;
}

export function scanFile(root: string, filename: string, config: ScannerConfig): Promise<ScannerMatch[]> {
    return runScannerWithConfig<ScanOutput>(config, 'scan-file', ['--root', root, '--file', filename]).then((output) =>
        output.items.map(toMatch)
    );
}

export function getAgentContext(root: string, config: ScannerConfig, version: 1 | 2 = 2): Promise<AgentContext> {
    return runScannerWithConfig<AgentContext>(config, 'agent-context', [
        '--root',
        root,
        '--schema-version',
        String(version),
    ]);
}

export function kill(): number {
    const processes = Array.from(currentProcesses);
    processes.forEach((process) => {
        process.kill('SIGINT');
    });
    return processes.length;
}
