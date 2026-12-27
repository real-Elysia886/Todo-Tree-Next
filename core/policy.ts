import { validatePolicy, createMatcher, isDone, todayUtc } from './tasks.js';
import { DebtReport, markdownText, debtMetadata } from './diff.js';

export const defaultRule = 'is:urgent is:overdue';

/** Evaluate additions only. Never offset newly introduced risks with removed tasks. */
export function evaluate(report: DebtReport, query = defaultRule, max = 0, today = todayUtc()) {
    if (!Number.isSafeInteger(max) || max < 0) throw new Error('Expected a non-negative integer for max');
    validatePolicy(query);
    const check = createMatcher(query, false, today);
    const findings = report.added.filter((item) => {
        const task = { ...debtMetadata(item), tag: item.tag, label: item.task ?? item.text, fsPath: item.file };
        return !isDone(task) && check(task);
    });
    return {
        ...report,
        policy: { query, max, today, passed: findings.length <= max, count: findings.length },
        findings,
    };
}

type Review = ReturnType<typeof evaluate>;

export function checklist(review: Review): string {
    const { policy, summary } = review;
    const lines = [
        '# TODO review · ' + (policy.passed ? 'PASS' : 'REVIEW'),
        '',
        markdownText(review.currentBranch) +
            ' vs ' +
            markdownText(review.baseBranch) +
            ' · ' +
            summary.added +
            ' added · ' +
            summary.removed +
            ' removed',
        '',
        'Rule — ' +
            markdownText(policy.query || 'all active additions') +
            ' · ' +
            policy.count +
            ' matched · ' +
            policy.max +
            ' allowed',
        '',
    ];
    for (const item of review.findings)
        lines.push(
            '- [ ] **' + markdownText(item.file) + ':' + item.line + '** — ' + markdownText(item.task ?? item.text)
        );
    if (!review.findings.length) lines.push('No matching additions.');
    return lines.join('\n') + '\n';
}

export function sarif(review: Review) {
    const id = 'todo-tree/new-task';
    const results = review.findings.map((item) => ({
        ruleId: id,
        level: review.policy.passed ? 'note' : 'warning',
        message: { text: item.task ?? item.text },
        locations: [
            {
                physicalLocation: {
                    artifactLocation: { uri: item.file.split('/').map(encodeURIComponent).join('/') },
                    region: { startLine: item.line, startColumn: item.column, endColumn: item.endColumn },
                },
            },
        ],
    }));
    return {
        version: '2.1.0',
        runs: [
            {
                tool: {
                    driver: {
                        name: 'Todo Tree Next',
                        rules: [
                            {
                                id,
                                shortDescription: { text: 'New task matches the review rule' },
                            },
                        ],
                    },
                },
                results,
            },
        ],
    };
}
