import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { workspaceRoot } from '../../../core/markLocation.js';
import { connect, dataFile, projectIdentity } from '../../../core/markReader.js';
import { findScannerPath } from '../config.js';
import { defaultPolicy, effective, policySchema, session, type Actor } from './model.js';

export const serverVersion = '0.4.0';
function scannerAvailable() {
    try {
        const file = findScannerPath();
        accessSync(file, constants.X_OK);
        return statSync(file).isFile();
    } catch {
        return false;
    }
}
export function capabilities(actor: Actor, forms: boolean) {
    const scanner = scannerAvailable();
    const stable = actor.conversation.source === 'launcher';
    return {
        marks: true,
        scanner,
        session: stable ? 'launcher' : 'process',
        approval: forms ? 'interactive' : 'workbench',
        clients: { claude: 'tested-launcher', stdio: 'tested-sdk' },
        location: ['relative-file', 'utf16', 'line-hash', 'context', 'git-rename', 'blob', 'symbol'],
        evidence: ['agent', 'human', 'file-fingerprint', 'round', 'commit', 'ci-reference', 'review-token'],
        review: {
            format: 'todo-tree-review/v1',
            scope: 'repository',
            default: 'advisory',
            strict: 'reviewed-digest-required',
        },
        handoff: {
            formats: ['text', 'todo-tree-handoff/v1'],
            import: 'local-reviewer-only',
            maxItems: 200,
            maxBytes: 2097152,
        },
        limits: {
            sourceBytes: 2097152,
            selectionLines: 20,
            pageSize: 200,
            candidateFiles: 1000,
            candidateCharacters: 16000000,
        },
        warnings: [
            ...(!stable ? ['No launcher session ID. Attribution lasts only for this process.'] : []),
            ...(!scanner
                ? ['Optional scanner unavailable. Disk scan and Agent Context require it. Review marks still work.']
                : []),
            ...(!forms ? ['Interactive approval unavailable. Request review in the local workbench.'] : []),
        ],
    };
}

// Never instantiate a writable Store, run migrations or prune requests during discovery.
export function diagnose(dir: string, templates: boolean) {
    const root = workspaceRoot(dir),
        file = dataFile(root),
        actor = session();
    const exists = existsSync(file);
    let policy = defaultPolicy();
    if (exists) {
        const db = connect(file, true);
        try {
            if (
                db.prepare('PRAGMA user_version').get()?.user_version !== 3 ||
                db.prepare('SELECT identity FROM workspace WHERE id=1').get()?.identity !== projectIdentity(root)
            )
                throw new Error('Store identity or format mismatch. Check ownership before importing.');
            const row = db.prepare('SELECT data FROM config WHERE id=1').get();
            if (row) policy = policySchema.parse(JSON.parse(String(row.data)));
        } finally {
            db.close();
        }
    }
    return {
        root,
        version: serverVersion,
        store: exists ? 'present' : 'absent',
        policy: effective(policy, actor),
        capabilities: capabilities(actor, false),
        ...(templates
            ? {
                  templates: {
                      claude: { command: 'todo-tree-marks', args: ['claude', '--root', root] },
                      stdio: { type: 'stdio', command: 'todo-tree-mcp', args: [root] },
                  },
                  previewOnly: true,
              }
            : {}),
    };
}
