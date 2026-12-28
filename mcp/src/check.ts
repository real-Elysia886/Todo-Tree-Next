#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { resolve } from 'node:path';
import { writeReceipt, checkManifest, agentSummary, type AgentReport } from './marks/manifest.js';
import { reviewSnapshot } from './reviewSnapshot.js';
import { checklist, evaluate, sarif } from '../../core/policy.js';

function combinedSarif(review: ReturnType<typeof evaluate>, agent: AgentReport) {
    const original = sarif(review),
        run = original.runs[0];
    const id = 'todo-tree/agent-risk';
    const results = agent.findings.flatMap((f) =>
        f.location
            ? [
                  {
                      ruleId: id,
                      level: agent.strict ? 'warning' : 'note',
                      message: { text: f.risk + ' · ' + f.ref + ' · ' + f.reason },
                      locations: [
                          {
                              physicalLocation: {
                                  artifactLocation: {
                                      uri: f.location.file.split('/').map(encodeURIComponent).join('/'),
                                  },
                                  region: { startLine: f.location.line },
                              },
                          },
                      ],
                  },
              ]
            : []
    );
    return {
        ...original,
        runs: [
            {
                ...run,
                properties: { agent },
                tool: {
                    driver: {
                        ...run.tool.driver,
                        rules: [
                            ...run.tool.driver.rules,
                            { id, shortDescription: { text: 'Agent risk needs verification' } },
                        ],
                    },
                },
                results: [...run.results, ...results],
            },
        ],
    };
}

async function main() {
    const { values } = parseArgs({
        options: {
            staged: { type: 'boolean' },
            'agent-receipt': { type: 'string' },
            'agent-manifest': { type: 'string' },
            'agent-strict': { type: 'boolean' },
            'agent-min-risk': { type: 'string' },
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
            'todo-tree-check (--staged | --base <ref>) [--root <path>] [--query "is:urgent is:overdue"] [--max 0] [--format markdown|json|sarif] [--agent-manifest FILE [--agent-strict [--agent-receipt FILE]] [--agent-min-risk low|normal|high|critical]]\n'
        );
        return;
    }
    if (Boolean(values.base) === Boolean(values.staged))
        throw new Error('Choose exactly one of --staged or --base <ref>');
    const format = values.format ?? 'markdown';
    if (!['json', 'markdown', 'sarif'].includes(format)) throw new Error('Unknown format: ' + format);
    if (!/^\d+$/.test(values.max ?? '0')) throw new Error('Expected a non-negative integer for --max');
    const root = resolve(values.root ?? '.');
    const report = await reviewSnapshot(root, values.base);
    const review = evaluate(report, values.query, Number(values.max ?? 0));
    if (values['agent-receipt'] !== undefined && !values['agent-strict'])
        throw new Error('CI receipts require --agent-strict.');
    if (values['agent-manifest'] !== undefined || values['agent-strict'] || values['agent-min-risk'] !== undefined) {
        if (!values.base || !('commit' in report.configuration))
            throw new Error('Agent review requires a committed target and --base.');
        const agent = checkManifest(
            root,
            values.base,
            report.configuration.commit,
            values['agent-manifest'],
            !!values['agent-strict'],
            values['agent-min-risk']
        );
        if (values['agent-receipt'] !== undefined)
            process.stderr.write('Agent scope receipt SHA-256 ' + writeReceipt(agent, values['agent-receipt']) + '\n');
        process.stdout.write(
            format === 'markdown'
                ? checklist(review) + '\n' + agentSummary(agent)
                : JSON.stringify(format === 'sarif' ? combinedSarif(review, agent) : { ...review, agent }, null, 2) +
                      '\n'
        );
        process.exitCode = review.policy.passed && agent.outcome !== 'blocked' ? 0 : 1;
        return;
    }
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
