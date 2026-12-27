import { parentPort, workerData } from 'node:worker_threads';
import { locateVisible, workspaceRoot, type Span } from '../core/markLocation';
import { readQueue } from '../core/markReader';

export type VisibleSource = { root: string; file: string; text: string };
export type Finding = { id: string; message: string; range: Required<Span> };
export type DiagnosticPage = { findings: Finding[]; error?: string };

// One short-lived read-only worker per refresh. No history, snapshots or chat IDs
// cross the message port. File contents never leave the local process.
export function diagnose({ root, file, text }: VisibleSource): DiagnosticPage {
    const findings: Finding[] = [];
    try {
        root = workspaceRoot(root);
        const queue = readQueue(root, file);
        const locations = locateVisible(
            root,
            file,
            queue.map((mark) => mark.anchor),
            text
        );
        locations.forEach(({ range }, i) => {
            if (!range) return;
            const m = queue[i];
            findings.push({
                id: m.id,
                range,
                message: '[' + m.kind + ' · ' + m.status + '] ' + m.reason + '\n' + m.verification,
            });
        });
        return { findings };
    } catch (e) {
        return { findings, error: e instanceof Error ? e.message : String(e) };
    }
}
if (parentPort) parentPort.postMessage((workerData as VisibleSource[]).map(diagnose));
