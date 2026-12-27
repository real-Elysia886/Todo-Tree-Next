// Read only the selected build. All fixtures, local marks, Git repositories and editor profiles are temporary.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import os from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { values: flags } = parseArgs({
  options: {
    project: { type: 'string' },
    code: { type: 'string' },
    headless: { type: 'boolean' },
  },
});
if (!flags.project || Boolean(flags.code) === Boolean(flags.headless)) {
  console.error(
    'node p1-regression.mjs --project <built checkout> (--code <VS Code executable> | --headless)',
  );
  process.exit(2);
}
const project = fs.realpathSync(resolve(flags.project));
const code = flags.code && fs.realpathSync(resolve(flags.code));
const dist = join(project, 'mcp', 'dist', 'mcp', 'src');
const exe = 'todo-scanner' + (process.platform === 'win32' ? '.exe' : '');
const binary = [join(project, 'dist/bin', exe), join(project, 'scanner/target/release', exe)].find((p) =>
  fs.existsSync(p),
);
if (
  !binary ||
  !fs.existsSync(join(dist, 'check.js')) ||
  (code && !fs.existsSync(join(project, 'dist/extension.js')))
) {
  console.error('Missing build. Run npm run verify and npm run mcp:build in the isolated checkout.');
  process.exit(2);
}
const temp = fs.realpathSync(os.tmpdir());
const base = fs.mkdtempSync(join(temp, 'ttn-recheck-'));
const records = [];
const result = (id, check, observed, expected) =>
  records.push({ id, ok: Boolean(check), observed, expected });
const moduleOf = (name) => import(pathToFileURL(join(dist, name + '.js')).href);
const cfg = { workspace: { mode: 'strict' }, agents: [], snapshots: false };
const file = 'sample.ts';
const original = 'charge(order);\nrefund(order);\n';
const create = (reason, extra = {}) => ({
  action: 'create',
  input: { file, line: 1, kind: 'uncertain', reason, verification: 'Compare two invocations', ...extra },
});
function git(root, ...args) {
  return execFileSync(
    'git',
    [
      '-c',
      'user.name=QA',
      '-c',
      'user.email=qa@example.invalid',
      '-c',
      'core.autocrlf=false',
      '-c',
      'core.hooksPath=' + join(base, 'empty-hooks'),
      ...args,
    ],
    { cwd: root, windowsHide: true, encoding: 'utf8', timeout: 20000 },
  ).trim();
}
const write = (root, name, contents) => fs.writeFileSync(join(root, name), contents);
function repo(name, title = 'sample') {
  const root = join(base, name);
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  write(root, 'README.md', title + '\n');
  write(root, file, original);
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'initial', '--no-gpg-sign');
  return root;
}
function guardPath(p) {
  assert.equal(dirname(base), temp);
  assert.ok(basename(base).startsWith('ttn-recheck-'));
  assert.equal(fs.realpathSync(base), base);
  assert.equal(dirname(p), base);
  if (fs.existsSync(p)) assert.equal(fs.realpathSync(p), p);
}
async function agentCases() {
  const { Marks } = await moduleOf('marks/service');
  const { session } = await moduleOf('marks/model');
  const actor = (suffix) =>
    session('Fixture', { TODO_TREE_AGENT: 'Fixture', TODO_TREE_CONVERSATION_ID: 'fixture-' + suffix });
  const a = actor('first'),
    b = actor('second');
  async function each(root, automatic, test) {
    const marks = new Marks(root);
    try {
      if (automatic) marks.store.configure(cfg);
      await test(marks, (op, actor = a) => marks.request(actor, 'mcp', op));
    } finally {
      marks.close();
    }
  }
  const first = repo('reuse', 'alpha');
  const old = join(base, 'old-alpha');
  await each(first, true, async (_, request) =>
    assert.equal((await request(create('Review alpha'))).status, 'created'),
  );
  guardPath(first);
  guardPath(old);
  assert.ok(!fs.existsSync(old));
  fs.renameSync(first, old);
  const second = repo('reuse', 'beta');
  assert.notEqual(git(second, 'rev-parse', 'HEAD'), git(old, 'rev-parse', 'HEAD'));
  await each(second, false, async (m, request) => {
    const mode = m.policy(a).mode,
      prior = m.list({}).total,
      write = (await request(create('Review beta'))).status;
    result(
      'A01',
      mode === 'manual' && prior === 0 && write === 'approval_required',
      { mode, prior, write },
      'manual, 0 records and approval required',
    );
  });
  const attempts = [];
  for (const action of ['update', 'resolve']) {
    const root = repo('approval-' + action);
    await each(root, false, async (m, request) => {
      const initial = create('Review ' + action);
      async function approve(op) {
        const challenge = await m.request(a, 'mcp', op, 'queue');
        assert.equal(challenge.status, 'approval_required');
        m.store.approve(challenge.requestId);
      }
      await approve(initial);
      const { mark } = await request(initial);
      assert.equal(mark.version, 1);
      const edit = { action, input: { id: mark.id, version: mark.version, note: 'Verified original line' } };
      await approve(edit);
      write(root, file, 'other(order);\n');
      let status;
      try {
        status = (await request(edit)).status;
      } catch (e) {
        if (!/chang|approv|stale|moved|anchor|location|source/i.test(e.message)) throw e;
        status = 'rejected';
      }
      const detail = m.get(mark.id);
      attempts.push({ action, status, version: detail.version, markStatus: detail.status });
    });
  }
  result(
    'A02',
    attempts.every(
      (x) =>
        ['rejected', 'approval_required'].includes(x.status) && x.version === 1 && x.markStatus === 'open',
    ),
    attempts,
    'Reject stale approvals, keep the current mark open and unchanged',
  );
  const same = repo('duplicate-lines');
  const source = 'function cat(){\n  return true;\n}\nfunction dog(){\n  return true;\n}\n';
  write(same, file, source);
  await each(same, true, async (m, request) => {
    const { mark } = await request(create('Check cat', { line: 2, symbol: 'cat' }));
    assert.equal(m.get(mark.id).location.state, 'exact');
    write(same, file, source.replace('return true', 'return false'));
    const { state, range } = m.get(mark.id).location;
    write(same, file, 'function dog(){\n  return true;\n}\nfunction cat(){\n  return false;\n}\n');
    const swapped = m.get(mark.id).location;
    const stale = (s) => ['changed', 'ambiguous', 'stale'].includes(s);
    result(
      'A03',
      stale(state) && range?.line !== 5 && stale(swapped.state) && swapped.range?.line !== 2,
      {
        state,
        line: range?.line ?? null,
        afterSwap: swapped.state,
        afterSwapLine: swapped.range?.line ?? null,
      },
      'No automatic relocation to dog',
    );
  });
  const evidenceRoot = repo('evidence');
  await each(evidenceRoot, true, async (m, request) => {
    const { mark } = await request(create('Verify original function'));
    const submitted = await request({
      action: 'resolve',
      input: { id: mark.id, version: mark.version, note: 'Passed old line' },
    });
    assert.equal(submitted.mark.status, 'review');
    write(evidenceRoot, file, 'save(order);\nrefund(order);\n');
    assert.equal(m.get(mark.id).location.state, 'changed');
    m.review({ id: mark.id, version: submitted.mark.version, action: 'reanchor', range: { file, line: 2 } });
    const info = m.get(mark.id);
    const oldAsCurrent = /^Submitted evidence: Passed old line/m.test(info.handoff);
    const retained = info.history.some((h) => h.note === 'Passed old line');
    result(
      'A04',
      info.status !== 'review' && !oldAsCurrent && retained,
      { status: info.status, oldAsCurrent, retained },
      'Invalidate current evidence while keeping history',
    );
  });
  const repeated = repo('duplicate-reports');
  await each(repeated, true, async (m, request) => {
    const initial = create('Check charge');
    const { mark } = await request(initial);
    await request(create('Check charge', { verification: 'Second observation' }), b);
    const secondSession = m.store.list({ search: 'fixture-second' }, true).total;
    const reports = m.get(mark.id).history.length;
    write(repeated, file, '// header\n' + original);
    await request(create('Check charge', { line: 2 }));
    const active = m.list({ status: 'open' }).total;
    result(
      'A05',
      secondSession === 1 && reports >= 2 && active === 1,
      { secondSession, reports, active },
      'Two traceable reports and one active mark after a line shift',
    );
  });
}
async function reviewCases() {
  const root = repo('git-review');
  fs.mkdirSync(join(root, '.todo-tree'));
  const config = (tags) => write(root, '.todo-tree/config.json', JSON.stringify(tags ? { tags } : {}));
  const stage = (text) => {
    write(root, file, text + '\n');
    git(root, 'add', '.');
  };
  function check(args = [], env = {}) {
    const c = spawnSync(
      process.execPath,
      [join(dist, 'check.js'), '--root', root, ...args, '--format', 'json'],
      {
        env: { ...process.env, ...env },
        cwd: root,
        windowsHide: true,
        encoding: 'utf8',
        timeout: 20000,
      },
    );
    if (c.error) throw c.error;
    assert.ok([0, 1, 2].includes(c.status), 'CLI did not terminate normally');
    if (c.status === 2) {
      assert.match(c.stderr, /todo-tree-check/);
      return { exit: 2 };
    }
    const json = JSON.parse(c.stdout);
    return { exit: c.status, added: json.summary.added, matches: json.policy.count };
  }
  const staged = (...args) => check(['--staged', ...args]);
  config(['TODO']);
  stage('// TODO P0 check');
  const tree = git(root, 'write-tree');
  assert.equal(staged().exit, 1);
  config(['FIXME']);
  const sameIndex = staged();
  assert.equal(tree, git(root, 'write-tree'));
  config(['TODO']);
  git(root, 'commit', '-qm', 'review case', '--no-gpg-sign');
  const branch = () => check(['--base', 'HEAD~1']);
  assert.equal(branch().exit, 1);
  config(['FIXME']);
  const sameCommit = branch();
  result(
    'G01',
    sameIndex.exit === 1 && sameCommit.exit === 1,
    { sameIndex, sameCommit },
    'Both fixed snapshots still require review (1)',
  );
  config();
  stage('// TODO P0 another check');
  assert.equal(staged().exit, 1);
  const empty = check(['--staged'], { TODO_TREE_TAGS: ' , ' });
  const typo = staged('--query', 'is:urgnet');
  result('G02', empty.exit === 2 && typo.exit === 2, { empty, typo }, 'Both invalid settings return 2');
  stage('/* TODO P3 polish */ work(); // FIXME P0 retry');
  const multiple = staged();
  result(
    'G03',
    multiple.exit === 1 && multiple.added === 2 && multiple.matches === 1,
    multiple,
    'Two tasks, one urgent finding (1)',
  );
  stage('- [ ] TODO P0 retry');
  assert.equal(staged().exit, 1);
  const box = check(['--staged'], { TODO_TREE_TAGS: 'TODO' });
  stage('- [X] TODO P0 done');
  const done = check(['--staged'], { TODO_TREE_TAGS: 'TODO' });
  result(
    'G04',
    box.exit === 1 && box.matches === 1 && done.exit === 0 && done.matches === 0,
    { box, done },
    'Match the open TODO (1) without reopening the completed item (0)',
  );
  stage('[X] P0 done\n// [X] P0 done\n- [X] P0 done');
  const { getAgentContext } = await moduleOf('scanner');
  const { loadConfig } = await moduleOf('config');
  const context = await getAgentContext(root, loadConfig(root));
  const tags = context.items.map((i) => i.tag);
  const high = context.summary.highPriority;
  result(
    'S01',
    tags.length === 3 && tags.every((t) => t === '[x]') && high === 0,
    { tags, high },
    'Three completed tags, zero high priority',
  );
}
function editorCases() {
  const root = repo('editor');
  fs.mkdirSync(join(root, 'src'));
  write(root, 'src/pay.ts', '// TODO P0 @target\n');
  write(
    root,
    'case.ts',
    '[x] = values;\nTODO?.run();\nconst value = "// TODO sample";\n// TODO valid task\n',
  );
  git(root, 'add', '.');
  const dest = join(base, 'host.json');
  const test = fileURLToPath(new URL('p1-host.cjs', import.meta.url));
  const env = { ...process.env, TT_RECHECK_RESULT: dest };
  delete env.ELECTRON_RUN_AS_NODE;
  const proc = spawnSync(
    code,
    [
      '--disable-extensions',
      '--disable-workspace-trust',
      '--skip-welcome',
      '--skip-release-notes',
      '--disable-updates',
      '--disable-telemetry',
      '--user-data-dir=' + join(base, 'profile'),
      '--extensions-dir=' + join(base, 'extensions'),
      '--extensionDevelopmentPath=' + project,
      '--extensionTestsPath=' + test,
      root,
    ],
    { cwd: project, env, windowsHide: true, timeout: 95000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 },
  );
  if (proc.error) throw proc.error;
  if (proc.status !== 0)
    console.error(
      [proc.stdout, proc.stderr]
        .join('\n')
        .split(/\r?\n/)
        .filter((s) => /p1-host|AssertionError|Unexpected output|ERR_ASSERTION|actual|expected/i.test(s))
        .slice(-14)
        .join('\n'),
    );
  assert.equal(proc.status, 0, 'VS Code tests did not complete');
  assert.ok(fs.existsSync(dest), 'VS Code did not return fixture results');
  const { edits, before, after } = JSON.parse(fs.readFileSync(dest, 'utf8'));
  assert.ok(edits[3] > 0 && before.every((n) => n === 1), 'Editor controls failed');
  result(
    'E01',
    edits.slice(0, 3).every((n) => n === 0),
    { edits },
    'No edits for expressions or strings, keep the comment action',
  );
  result(
    'E02',
    after.every((n) => n === 1),
    { before, after },
    'One matching file in each scope before and after the include glob',
  );
}
try {
  for (const key of Object.keys(process.env)) if (/^(GIT_|TODO_TREE_)/i.test(key)) delete process.env[key];
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_CONFIG_GLOBAL = join(base, 'empty.gitconfig');
  fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '');
  process.env.TODO_TREE_MARK_HOME = join(base, 'private');
  process.env.TODO_TREE_SCANNER_PATH = binary;
  const head = git(project, 'rev-parse', 'HEAD');
  await agentCases();
  await reviewCases();
  if (code) editorCases();
  assert.equal(records.length, code ? 12 : 10);
  const failed = records.filter((r) => !r.ok).map((r) => r.id);
  console.log(
    JSON.stringify(
      {
        head,
        platform: process.platform,
        node: process.version,
        skipped: code ? [] : ['E01', 'E02'],
        failed,
        records,
      },
      null,
      2,
    ),
  );
  process.exitCode = failed.length > 0 ? 1 : 0;
} catch (e) {
  console.error('Incomplete run. Do not interpret this as a successful regression check.', e.message);
  process.exitCode = 2;
} finally {
  try {
    guardPath(join(base, 'temporary'));
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  } catch (e) {
    console.error('Temporary fixture cleanup failed.', e.message);
    process.exitCode = 2;
  }
}
