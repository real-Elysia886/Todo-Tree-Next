// Run against a separate compiled checkout or an installed Agent 0.3.1 tarball.
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { Marks } from '../dist/mcp/src/marks/service.js';
import { connect, dataFile } from '../dist/core/markReader.js';

assert(process.argv[2], 'Pass the path to Agent 0.3.1 dist');
const old = resolve(process.argv[2], 'mcp/src');
const { Marks: Legacy } = await import(pathToFileURL(join(old, 'marks/service.js')));
const { session } = await import(pathToFileURL(join(old, 'marks/model.js')));
const actor = session('Fixture', {});
const base = realpathSync(mkdtempSync(join(tmpdir(), 'marks-rollback-'))),
    root = join(base, 'repo');
mkdirSync(root);
process.env.TODO_TREE_MARK_HOME = join(base, 'store');
const oldCli = (...args) => {
    const p = spawnSync(process.execPath, [join(old, 'markCli.js'), ...args], {
        cwd: root,
        windowsHide: true,
        encoding: 'utf8',
    });
    assert.equal(p.status, 0, p.stderr);
    return JSON.parse(p.stdout);
};
try {
    writeFileSync(join(root, 'refund.ts'), 'refund();\n');
    const legacy = new Legacy(root);
    let id;
    try {
        const result = await legacy.request(
            actor,
            'mcp',
            {
                action: 'create',
                input: {
                    file: 'refund.ts',
                    line: 1,
                    kind: 'critical',
                    reason: 'Refund retry',
                    verification: 'Replay twice',
                },
            },
            async () => true
        );
        id = result.mark.id;
        legacy.review({ id, action: 'note', note: 'baseline', version: 1 });
    } finally {
        legacy.close();
    }
    const file = dataFile(root),
        backup = join(base, 'closed.backup');
    copyFileSync(file, backup);
    const schema = () => {
        const db = connect(file, true);
        try {
            return db.prepare('PRAGMA user_version').get().user_version;
        } finally {
            db.close();
        }
    };
    assert.equal(schema(), 3);
    assert.equal(oldCli('show', id).history.length, 2);
    const m = new Marks(root);
    try {
        assert.equal(m.get(id).risk, 'critical');
        assert.equal(m.policy(actor).mode, 'manual');
        assert.throws(
            () =>
                m.store.write(() => {
                    const mark = m.store.get(id);
                    mark.reason = 'rolled back';
                    m.store.put(mark);
                    throw Error('simulated failure');
                }),
            /simulated/
        );
        assert.equal(m.get(id).reason, 'Refund retry');
        m.review({ id, version: 2, action: 'defer', deferUntil: '2035-04-01' });
        m.review({ id, version: 3, action: 'evidence', check: 'Replay twice', result: 'passed' });
    } finally {
        m.close();
    }
    assert.equal(schema(), 3);
    const after = oldCli('show', id);
    assert.equal(after.history.length, 4);
    assert.equal(after.status, 'review');
    const upgraded = join(base, 'upgraded.backup');
    copyFileSync(file, upgraded);
    copyFileSync(backup, file);
    assert.equal(oldCli('show', id).history.length, 2);
    assert.equal(oldCli('policy').mode, 'manual');
    copyFileSync(upgraded, file);
    const reopened = new Marks(root);
    try {
        assert.equal(reopened.get(id).verificationState, 'current');
        assert.equal(reopened.get(id).deferUntil, '2035-04-01');
    } finally {
        reopened.close();
    }
    assert.equal(readFileSync(join(root, 'refund.ts'), 'utf8'), 'refund();\n');
    console.log(
        JSON.stringify({
            schema: 3,
            history: [2, 4, 2, 4],
            failedTransaction: 'rolled back',
            oldCli: 'readable',
            restored: 'manual',
            source: 'unchanged',
        })
    );
} finally {
    rmSync(base, { recursive: true, force: true, maxRetries: 5 });
}
