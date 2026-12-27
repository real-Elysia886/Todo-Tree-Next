import * as fs from 'fs';
import * as path from 'path';
import { randomUUID } from 'node:crypto';
import { AgentAnnotation } from './types.js';

interface AnnotationStore {
    version: number;
    annotations: (AgentAnnotation & { timestamp: string })[];
}

function annotationPath(root: string): string {
    const dir = path.join(root, '.todo-tree');
    const file = path.join(dir, 'annotations.json');
    for (const entry of [dir, file]) {
        if (fs.lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink())
            throw new Error('Use a local annotation store within the workspace');
    }
    return file;
}

// Compare metadata only. A missing or unsafe store can later be recreated.
export function annotationVersion(root: string) {
    try {
        const stat = fs.lstatSync(annotationPath(root), { bigint: true, throwIfNoEntry: false });
        if (stat?.isFile()) return [stat.dev, stat.ino, stat.mtimeNs, stat.ctimeNs, stat.size].join('/');
    } catch {
        // A directory replacement or a transient access error must not stop the subscription.
    }
    return undefined;
}

export function loadAnnotations(root: string): AnnotationStore {
    const filePath = annotationPath(root);
    if (!fs.existsSync(filePath)) return { version: 1, annotations: [] };
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (data?.version !== 1 || !Array.isArray(data.annotations)) throw new Error('Unknown annotation store format');
    return data;
}

function saveAnnotations(root: string, store: AnnotationStore): void {
    const filePath = annotationPath(root);
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = filePath + '.' + randomUUID() + '.tmp';
    try {
        fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), { encoding: 'utf8', flag: 'wx' });
        fs.renameSync(tmpPath, filePath);
    } finally {
        fs.rmSync(tmpPath, { force: true });
    }
}

export function addAnnotations(root: string, annotations: AgentAnnotation[]): number {
    const store = loadAnnotations(root);
    const timestamp = new Date().toISOString();
    for (const annotation of annotations) {
        store.annotations.push({ ...annotation, timestamp });
    }
    saveAnnotations(root, store);
    return annotations.length;
}

export function clearAnnotations(root: string, source?: string): number {
    if (source !== undefined && !source.trim()) throw new Error('Expected a nonempty annotation source.');
    const store = loadAnnotations(root);
    const before = store.annotations.length;
    if (source) {
        store.annotations = store.annotations.filter((a) => a.source !== source);
    } else {
        store.annotations = [];
    }
    saveAnnotations(root, store);
    return before - store.annotations.length;
}
