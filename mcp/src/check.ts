#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { generateReport, stagedReport } from '../../core/review.js';
import { checklist, evaluate, sarif } from '../../core/policy.js';
import { loadConfig } from './config.js';

async function main() {
    const { values } = parseArgs({
        options: {
            staged: { type: 'boolean' },
            base: { type: 'string' },
            root: { type: 'string' },
            query: { type: 'string' },
            max: { type: 'string' },
            format: { type: 'string' },
            help: { type: 'boolean', short: 'h' },
        },
    });
    if (values.help) {
        process.stdout.write(
            'todo-tree-check (--staged | --base <ref>) [--root <path>] [--query "is:urgent is:overdue"] [--max 0] [--format markdown|json|sarif]\n'
        );
        return;
    }
    if (Boolean(values.base) === Boolean(values.staged))
        throw new Error('Choose exactly one of --staged or --base <ref>');
    const format = values.format ?? 'markdown';
    if (!['json', 'markdown', 'sarif'].includes(format)) throw new Error('Unknown format: ' + format);
    if (!/^\d+$/.test(values.max ?? '0')) throw new Error('Expected a non-negative integer for --max');
    const root = resolve(values.root ?? '.');
    const { tags, caseSensitive } = loadConfig(root);
    const report = values.base
        ? await generateReport(root, values.base, tags, caseSensitive)
        : await stagedReport(root, tags, caseSensitive);
    const review = evaluate(report, values.query, Number(values.max ?? 0));
    process.stdout.write(
        format === 'markdown'
            ? checklist(review)
            : JSON.stringify(format === 'sarif' ? sarif(review) : review, null, 2) + '\n'
    );
    process.exitCode = review.policy.passed ? 0 : 1;
}

main().catch((error: unknown) => {
    process.stderr.write('todo-tree-check: ' + (error instanceof Error ? error.message : String(error)) + '\n');
    process.exitCode = 2;
});
