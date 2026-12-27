require('ts-node/register/transpile-only');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { generateReport, stagedReport, parseDiffForTodos } = require('../core/review.ts');
const { evaluate, sarif, checklist } = require('../core/policy.ts');
const { stagedBlobs, readBlobs } = require('../src/gitIndex.ts');
const tags = ['TODO', 'BUG', '[x]', '[ ]'];

QUnit.module('Git review', (hooks) => {
    let root;
    const git = (...args) =>
        execFileSync(
            'git',
            [
                '-c',
                'commit.gpgsign=false',
                '-c',
                'user.name=Test',
                '-c',
                'user.email=test@example.org',
                '-c',
                'core.autocrlf=false',
                '-c',
                'core.hooksPath=disabled-hooks',
                ...args,
            ],
            { cwd: root, windowsHide: true }
        );
    const write = (file, text) => fs.writeFileSync(path.join(root, file), text);
    hooks.beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'todo-next-review-'));
        git('init', '-b', 'main', '-q');
    });
    hooks.afterEach(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));

    QUnit.test(
        'staged objects survive edits, spaces, unicode, newlines and binary or oversized neighbors',
        async (assert) => {
            const name = '中文 文件 #1.ts';
            const text = '🦀\r\n// TODO P0 @alice due:2000-01-01 #api\r\n';
            write(name, text);
            write('large.ts', 'a'.repeat(1500));
            write('other.ts', 'line one\n// TODO b\n');
            write('copied.ts', text);
            write('a.bin', Buffer.from([0, 1, 10, 20]));
            write('bad-utf8.ts', Buffer.from([255, 255]));
            if (process.platform !== 'win32') write('new\nline.ts', '// TODO new');
            git('add', '.');
            write(name, '// TODO working copy');
            fs.unlinkSync(path.join(root, 'copied.ts'));
            const refs = await stagedBlobs(root, 1024, (file) => file !== 'other.ts');
            const seen = new Map();
            for await (const { ref, text } of readBlobs(root, refs, () => true)) seen.set(ref.file, text);
            assert.equal(seen.size, process.platform === 'win32' ? 2 : 3);
            assert.equal(seen.get(name), text);
            assert.equal(seen.get('copied.ts'), text);
            assert.false(refs.some((r) => r.file === 'large.ts'));
            for await (const row of readBlobs(root, refs, () => false)) assert.ok(false, row.ref.file);
        }
    );

    QUnit.test(
        'streams patches above 10 MiB and retains the last task and its original line number',
        async (assert) => {
            const line = 'const data = "' + 'x'.repeat(1000) + '";\n';
            const total = 11000;
            const file = 'big.ts';
            write(file, '// TODO P3 start\n' + line.repeat(total) + '// TODO P0 末尾任务 🎯 @lin');
            git('add', file);
            const report = await stagedReport(root, tags);
            assert.deepEqual(
                report.added.map((item) => item.line),
                [1, total + 2]
            );
            assert.equal(report.added[1].text, '// TODO P0 末尾任务 🎯 @lin');
            assert.equal(evaluate(report).policy.count, 1);
        }
    );

    QUnit.test('reports Git failures instead of treating them as an empty patch', async (assert) => {
        await assert.rejects(stagedReport(path.join(root, 'missing'), tags), /git|ENOENT/i);
    });

    QUnit.test('separates staged from unstaged, uses real line numbers and encodes SARIF locations', async (assert) => {
        fs.mkdirSync(path.join(root, 'sub'));
        const file = 'sub/中文 file #1.ts';
        write(file, 'first\n// TODO P0 remove\nthird\n');
        git('add', '.');
        git('commit', '-qm', 'initial');
        git('checkout', '-qb', 'feature');
        write(file, 'first\nsecond\nthird\n// TODO P1 <fix> @alice\n- [x] P0 completed\n');
        write('outside.ts', '// TODO P0 omitted by subfolder');
        git('add', '.');
        write(file, '// TODO P0 unstaged');
        const sub = path.join(root, 'sub');
        const report = await stagedReport(sub, tags);
        assert.deepEqual(report.summary, { added: 2, removed: 1, net: 1 });
        assert.equal(report.removed[0].line, 2);
        assert.equal(report.added[0].line, 4);
        assert.equal(report.added[0].file, '中文 file #1.ts');
        const review = evaluate(report);
        assert.equal(review.policy.count, 1);
        assert.notOk(review.policy.passed);
        assert.ok(checklist(review).includes('\\<fix\\>'));
        assert.ok(evaluate(report, 'is:urgent', 1).policy.passed);
        assert.equal(evaluate(report, '', 0).policy.count, 1);
        const location = sarif(review).runs[0].results[0].locations[0].physicalLocation;
        assert.equal(location.region.startLine, 4);
        assert.equal(location.artifactLocation.uri, encodeURIComponent('中文 file #1.ts'));
        git('commit', '-qm', 'feature');
        const branch = await generateReport(sub, 'main', tags);
        assert.deepEqual(branch.added, report.added);
        assert.deepEqual(branch.removed, report.removed);
        assert.equal(branch.currentBranch, 'feature');
        assert.equal((await stagedReport(sub, tags)).summary.added, 0);
        await assert.rejects(generateReport(sub, '--bad', tags), /Invalid Git revision/);
    });

    QUnit.test('ignores code metadata and completed Markdown before a high-priority label', (assert) => {
        const added = parseDiffForTodos(
            [
                '+++ b/x.ts',
                '@@ -0,0 +1,3 @@',
                "+const P0 = '@admin'; // TODO P3 @alice",
                '+- [X] TODO P0 done',
                '+// TODO P1 @lin',
            ].join('\n'),
            tags
        );
        assert.deepEqual(
            evaluate({ added }).findings.map((f) => f.line),
            [3]
        );
        assert.deepEqual(
            evaluate({ added }, 'owner:alice').findings.map((f) => f.line),
            [1]
        );
        assert.equal(added[1].tag, '[x]');
    });

    QUnit.test('skips code identifiers and uses metadata from the comment, preserving Git line numbers', (assert) => {
        const added = parseDiffForTodos(
            [
                '+++ b/a.ts',
                '@@ -0,0 +1,6 @@',
                '+const TODO = P0;',
                '+const note = "TODO P1";',
                '+const TODO = P0; // TODO P3 @bob',
                '+* [X] // TODO P0 done',
                '+// TODO! hotfix',
                '+1) [ ] P1 now',
            ].join('\n'),
            tags
        );
        assert.deepEqual(
            added.map((f) => f.line),
            [3, 4, 5, 6]
        );
        assert.deepEqual(
            evaluate({ added }).findings.map((f) => f.line),
            [5, 6]
        );
        assert.deepEqual(
            evaluate({ added }, 'owner:bob priority:P3').findings.map((f) => f.line),
            [3]
        );
    });

    QUnit.test('validates renamed and deleted paths, hunk headers and case sensitivity', (assert) => {
        const patch = [
            'diff --git a/from b/to',
            '--- a/from',
            '+++ b/to',
            '@@ -18,2 +19,2 @@',
            '--- TODO old',
            '+++ todo new',
            ' line',
            '@@ -100 +221 @@',
            '-// BUG old',
            '+// todo replacement',
        ].join('\n');
        const items = parseDiffForTodos(patch, tags, false);
        assert.deepEqual(
            items.map(({ file, line, tag }) => [file, line, tag]),
            [
                ['from', 18, 'TODO'],
                ['to', 19, 'TODO'],
                ['from', 100, 'BUG'],
                ['to', 221, 'TODO'],
            ]
        );
        assert.equal(parseDiffForTodos(patch, tags, true).length, 2);
        assert.throws(() => evaluate({ added: [] }, '', -1), /non-negative/);
    });
});
