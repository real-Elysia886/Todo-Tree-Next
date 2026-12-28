import { defaultRegex } from '../../core/pattern.js';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { z } from 'zod';
import { fileURLToPath } from 'url';

export interface ScannerConfig {
    tags: string[];
    regex: string;
    caseSensitive: boolean;
    excludeGlobs: string[];
    includeGlobs: string[];
    includeHiddenFiles: boolean;
    maxFileSize: number;
    scannerPath: string;
}

const DEFAULT_CONFIG: ScannerConfig = {
    tags: ['BUG', 'HACK', 'FIXME', 'TODO', 'XXX', '[ ]', '[x]'],
    regex: defaultRegex,
    caseSensitive: true,
    excludeGlobs: ['**/node_modules/*/**'],
    includeGlobs: [],
    includeHiddenFiles: false,
    maxFileSize: 1024 * 1024,
    scannerPath: '',
};

function executableName(): string {
    return process.platform === 'win32' ? 'todo-scanner.exe' : 'todo-scanner';
}

function candidateScannerPaths(): string[] {
    const exe = executableName();
    const dir = path.dirname(fileURLToPath(import.meta.url));
    // Resolve relative to the installed package, never a binary in the client's working directory.
    const packageDir = path.resolve(
        dir,
        path.basename(path.dirname(dir)) === 'mcp' && path.basename(path.resolve(dir, '../..')) === 'dist'
            ? '../../..'
            : '..'
    );
    const repo = path.dirname(packageDir);
    const candidates = [path.join(packageDir, 'bin', exe)];
    if (path.basename(packageDir) === 'mcp' && fs.existsSync(path.join(repo, 'scanner', 'Cargo.toml'))) {
        candidates.push(
            path.join(repo, 'scanner', 'target', 'release', exe),
            path.join(repo, 'scanner', 'target', 'debug', exe),
            path.join(repo, 'dist', 'bin', exe)
        );
    }
    return candidates;
}

export function findScannerPath(): string {
    const envPath = process.env.TODO_TREE_SCANNER_PATH;
    if (envPath) {
        if (!fs.existsSync(envPath)) throw new Error('TODO_TREE_SCANNER_PATH does not exist: ' + envPath);
        return path.resolve(envPath);
    }

    return candidateScannerPaths().find((p) => fs.existsSync(p)) || '';
}

const configFileSchema = z
    .object({
        tags: z.array(z.string().trim().min(1)).min(1),
        regex: z.string().min(1),
        caseSensitive: z.boolean(),
        excludeGlobs: z.array(z.string()),
        includeGlobs: z.array(z.string()),
        includeHiddenFiles: z.boolean(),
        maxFileSize: z.number().int().positive().safe(),
    })
    .partial();

function loadConfigFile(root: string, snapshot?: string | null): Partial<ScannerConfig> {
    const candidates: Array<{ path: string; required: boolean }> = [
        { path: path.join(root, '.todo-tree', 'config.json'), required: false },
        { path: path.join(os.homedir(), '.config', 'todo-tree', 'config.json'), required: false },
    ];

    const envConfig = process.env.TODO_TREE_CONFIG;
    if (snapshot !== undefined) {
        candidates.shift();
        if (!envConfig && snapshot !== null) return configFileSchema.parse(JSON.parse(snapshot.replace(/^\uFEFF/, '')));
    }
    if (envConfig) {
        candidates.unshift({ path: envConfig, required: true });
    }

    for (const candidate of candidates) {
        if (!fs.existsSync(candidate.path)) {
            if (candidate.required) {
                throw new Error(`TODO_TREE_CONFIG file not found: ${candidate.path}`);
            }
            continue;
        }

        try {
            const raw = fs.readFileSync(candidate.path, 'utf8');
            return configFileSchema.parse(JSON.parse(raw.replace(/^\uFEFF/, '')));
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            throw new Error(`Failed to load Todo Tree config ${candidate.path}: ${message}`);
        }
    }

    return {};
}

function parseEnvTags(): string[] | undefined {
    const raw = process.env.TODO_TREE_TAGS;
    if (raw === undefined) return undefined;
    if (!raw.split(',').some((v) => v.trim())) throw new Error('TODO_TREE_TAGS requires at least one tag.');
    return raw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
}

function parseEnvGlobs(): string[] | undefined {
    const raw = process.env.TODO_TREE_EXCLUDE_GLOBS;
    if (!raw) return undefined;
    return raw
        .split(',')
        .map((g) => g.trim())
        .filter(Boolean);
}

export function loadConfig(root: string, snapshot?: string | null): ScannerConfig {
    const fileConfig = loadConfigFile(root, snapshot);

    const config: ScannerConfig = {
        tags: parseEnvTags() || fileConfig.tags || DEFAULT_CONFIG.tags,
        regex: fileConfig.regex || DEFAULT_CONFIG.regex,
        caseSensitive: fileConfig.caseSensitive ?? DEFAULT_CONFIG.caseSensitive,
        excludeGlobs: parseEnvGlobs() || fileConfig.excludeGlobs || DEFAULT_CONFIG.excludeGlobs,
        includeGlobs: fileConfig.includeGlobs || DEFAULT_CONFIG.includeGlobs,
        includeHiddenFiles: fileConfig.includeHiddenFiles ?? DEFAULT_CONFIG.includeHiddenFiles,
        maxFileSize: fileConfig.maxFileSize || DEFAULT_CONFIG.maxFileSize,
        scannerPath: snapshot === undefined ? findScannerPath() : '',
    };

    return config;
}
