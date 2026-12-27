import { execGit, generateReport, stagedIdentity, stagedReport } from '../../core/review.js';
import { loadConfig } from './config.js';

// Resolve the config blob inside this workspace (including subdirectory roots).
// Never fall back to an unstaged project file if this snapshot has no config.
export async function reviewSnapshot(root: string, base?: string, explicitTags?: string[]) {
    if (base !== undefined && !base.trim()) throw new Error('Invalid Git revision.');
    const file = '.todo-tree/config.json';
    async function snapshot() {
        const ref = base ? (await execGit(['rev-parse', '--verify', 'HEAD'], root)).trim() : undefined;
        const index = ref ? undefined : await stagedIdentity(root);
        const row = await execGit(
            ref ? ['ls-tree', '-z', ref, '--', file] : ['ls-files', '--stage', '-z', '--', file],
            root
        );
        if (!row) return { ref, index, oid: null };
        const entries = row.split('\0').filter(Boolean);
        const [mode, kind, stage] = entries[0].split('\t')[0].split(' ');
        if (entries.length !== 1 || !mode.startsWith('100') || (!ref && stage !== '0'))
            throw new Error('Expected a regular, conflict-free project configuration.');
        return { ref, index, oid: ref ? stage : kind };
    }
    const { oid, ref, index } = await snapshot();
    const contents = oid ? await execGit(['cat-file', 'blob', oid], root) : null;
    const config = loadConfig(root, contents);
    const tags = explicitTags ?? config.tags,
        caseSensitive = config.caseSensitive;
    const report = base
        ? await generateReport(root, base, tags, caseSensitive, ref)
        : await stagedReport(root, tags, caseSensitive);
    const after = await snapshot();
    if (oid !== after.oid || ref !== after.ref || index !== after.index)
        throw new Error('Review snapshot changed. Retry the check.');
    return {
        ...report,
        configuration: {
            source: process.env.TODO_TREE_CONFIG ? 'explicit' : oid ? (base ? 'commit' : 'index') : 'user-or-default',
            tags,
            caseSensitive,
            ...(ref ? { commit: ref } : { index }),
            configBlob: process.env.TODO_TREE_CONFIG ? undefined : (oid ?? undefined),
            tagsOverride: explicitTags
                ? 'request'
                : process.env.TODO_TREE_TAGS !== undefined
                  ? 'environment'
                  : undefined,
        },
    };
}
