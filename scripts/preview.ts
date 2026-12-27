/** Browser demo only. No workspace data or VS Code APIs. */
import { copyChecklist, Inbox, PAGE_SIZE, readView, Snapshot, Entry, View } from '../src/inbox';
import type { SearchResult, Scope } from '../src/searchResults';
import { metadataOf } from '../core/tasks';
import { parseDiffForTodos } from '../core/diff';
import { evaluate } from '../core/policy';

const zh = document.documentElement.lang.startsWith('zh');
const samples = [
    [
        'FIXME',
        'Reject expired refresh tokens',
        '拒绝已过期的刷新令牌',
        'auth/session.ts',
        'P0 @alice due:2026-05-06 #security',
    ],
    [
        'BUG',
        'Retry interrupted uploads without duplicating chunks',
        '上传中断后重试时避免重复写入分片',
        'storage/upload.ts',
        'P1 @lin due:2026-05-09',
    ],
    [
        'TODO',
        'Add a fallback for offline checkout',
        '为离线结算增加降级处理',
        'checkout/payment.ts',
        'P0 @rui due:2026-05-18 #api',
    ],
    [
        'TODO',
        'Move invoice generation to the worker',
        '将发票生成移到后台队列',
        'billing/invoice.ts',
        'P1 @maya due:2026-05-23',
    ],
    ['HACK', 'Replace the legacy cache adapter', '替换旧版缓存适配器', 'cache/adapter.ts', 'P1'],
    [
        'TODO',
        'Cover empty search results in tests',
        '补充搜索无结果时的测试',
        'search/query.test.ts',
        'P2 @lin due:2026-05-25',
    ],
    ['[ ]', 'Document the retry policy', '编写重试策略文档', 'docs/operations.md', 'P2 @alice'],
    ['TODO', 'Split profile settings into sections', '将个人设置按功能分组', 'account/profile.ts', 'P3'],
    [
        '[x]',
        'Hide internal flags in API responses',
        '从 API 响应中移除内部开关',
        'api/schema.ts',
        'P1 @rui due:2026-05-01',
    ],
    ['TODO', 'Check keyboard navigation on narrow screens', '验证窄屏下的键盘导航', 'ui/navigation.ts', ''],
    ['FIXME', 'Handle a missing timezone', '处理缺少时区信息的情况', 'time/format.ts', '@maya'],
    ['[ ]', 'Add a migration guide', '补充数据迁移指引', 'docs/upgrade.md', ''],
];
const areas = ['store', 'admin', 'partner', 'mobile'];
const data: Entry[] = areas.flatMap((area, k) =>
    samples.map(([tag, en, cn, path, meta], i) => {
        const file = 'packages/' + area + '/src/' + path;
        const priority = k ? 'P' + (2 + (k % 2)) : meta.match(/^P[0-3]/)?.[0];
        const extra = meta.replace(/^P\d\s?/, '').replace(k ? /due:\S+\s?/g : /^$/, '');
        const label = [tag, priority, zh ? cn : en, extra].filter(Boolean).join(' ').trim();
        return {
            tag,
            label,
            file,
            fsPath: file,
            source: { line: 24 + i * 13 + k, column: 1 } as SearchResult,
            ...metadataOf(label),
        };
    })
);
const today = '2026-05-12';
const working = data[7];
const stagedLabel = working.label.replace('P3', 'P1');
let staged: Entry = { ...working, label: stagedLabel, ...metadataOf(stagedLabel) };
let scope: Scope = 'workspace';
const model = () =>
    new Inbox(
        scope === 'staged' ? [...data.slice(0, 3), staged] : scope === 'changed' ? data.slice(0, 14) : data,
        today
    );
let inbox = model();
let view: View = { query: '', page: 0, order: 'priority' };
let pins = ['is:active owner:alice', 'label:api -path:test'];
let revision = 0;
let treeFilter = '';
let engine = 'auto',
    mode = 'workspace',
    maxFileSize = 1048576;

function send(command: string, value: unknown) {
    const { matches, visible } = inbox.select(view);
    switch (command) {
        case 'view':
            view = readView(value) ?? view;
            break;
        case 'pin': {
            const q = view.query.trim();
            if (!q) return;
            pins = pins.includes(q) ? pins.filter((p) => p !== q) : [q, ...pins].slice(0, 10);
            break;
        }
        case 'apply':
            treeFilter = view.query;
            break;
        case 'open':
            showPreview(visible[Number(value)]);
            return;
        case 'review':
            showPreview();
            return;
        case 'copy':
            void navigator.clipboard.writeText(copyChecklist(matches));
            return;
        case 'refresh':
        case 'staged':
        case 'changed':
            scope = command === 'refresh' ? 'workspace' : command;
            inbox = model();
            break;
        case 'mode':
            mode = String(value);
            break;
        case 'engine':
            engine = String(value);
            break;
        case 'size':
            maxFileSize = Number(value);
            break;
    }
    const result = inbox.select(view);
    const state: Snapshot = {
        ...view,
        scope,
        stats: inbox.stats,
        revision: ++revision,
        rows: result.rows,
        page: result.page,
        count: result.matches.length,
        pageSize: PAGE_SIZE,
        busy: false,
        workspace: 'atlas-commerce · ' + (zh ? '示例' : 'demo'),
        mode,
        maxFileSize,
        engine,
        pins,
        treeFilter,
        trend: [61, 59, 62, 56, 57, 52, 55, 51, 46, 48].map((count, i) => ({
            count,
            date: '2026-05-' + String(i + 3).padStart(2, '0'),
        })),
    };
    window.postMessage(state, '*');
}

Object.assign(window, {
    acquireVsCodeApi: () => ({
        postMessage: ({ command, value }: { command: string; value: unknown }) => send(command, value),
        getState: () => undefined,
        setState: () => {},
    }),
});

function showPreview(entry?: Entry) {
    const review = !entry;
    const item = entry ?? staged;
    const panel = document.createElement('dialog');
    panel.setAttribute('aria-labelledby', 'demoTitle');
    panel.className = 'demo';
    const add = <K extends keyof HTMLElementTagNameMap>(tag: K, text: string) => {
        const element = document.createElement(tag);
        element.textContent = text;
        panel.append(element);
        return element;
    };
    const title = review ? (zh ? '暂存区审查' : 'Staged review') : zh ? '任务位置' : 'Task location';
    add('small', zh ? 'ATLAS-COMMERCE  /  离线示例' : 'ATLAS-COMMERCE  /  OFFLINE DEMO');
    add('h2', title).id = 'demoTitle';
    add('p', item.file + ':' + item.source.line);
    const isPair = item.file === working.file;
    function code(entry: Entry, diff = false) {
        const prefix = entry.file.endsWith('.md') ? '- ' : '// ';
        return (diff ? '+ ' : '') + prefix + entry.label;
    }
    if (isPair) {
        add('strong', zh ? '工作副本' : 'Working tree');
        add('pre', code(working));
        add('strong', zh ? '暂存区新增行' : 'Staged addition');
        const line = add('pre', code(staged, true));
        line.className = 'addition';
        const status = add('output', '');
        const why = add('p', '');
        const toggle = add('button', '');
        toggle.className = 'primary';
        const render = () => {
            const n = staged.source.line;
            const patch = [
                '--- a/' + staged.file,
                '+++ b/' + staged.file,
                '@@ -' + (n - 1) + ',0 +' + n + ' @@',
                '+' + code(staged),
            ].join('\n');
            const added = parseDiffForTodos(patch, ['TODO']);
            const report = evaluate(
                {
                    added,
                    removed: [],
                    baseBranch: 'HEAD',
                    currentBranch: 'index',
                    generatedAt: today,
                    summary: { added: added.length, removed: 0, net: added.length },
                },
                undefined,
                0,
                today
            );
            line.textContent = code(staged, true);
            const pass = report.policy.passed;
            status.className = pass ? 'passed' : 'warn';
            status.textContent =
                (pass ? (zh ? '通过' : 'PASS') : zh ? '需要审查' : 'REVIEW') + '   ·   ' + report.policy.query;
            why.textContent = pass
                ? zh
                    ? '重新暂存后，索引中的 P3 通过了默认规则。'
                    : 'After staging again, the indexed P3 passes the default rule.'
                : zh
                  ? '只改工作副本时，提交仍会包含 P1。审查只读取暂存区新增的任务。'
                  : 'Editing the working copy still leaves a P1 in this commit. Review checks staged additions.';
            toggle.textContent = pass
                ? zh
                    ? '还原示例'
                    : 'Reset example'
                : zh
                  ? '模拟重新暂存 P3'
                  : 'Simulate staging P3';
        };
        toggle.onclick = () => {
            staged = staged === working ? { ...working, label: stagedLabel, ...metadataOf(stagedLabel) } : working;
            inbox = model();
            render();
            send('update', undefined);
        };
        render();
    } else {
        add('pre', code(item));
        add(
            'p',
            zh
                ? '在 VS Code 中，选择任务会打开对应文件并定位到这一行。'
                : 'In VS Code, choosing a task opens the source file at this line.'
        );
        add('button', zh ? '试用暂存区审查' : 'Try staged review').onclick = () => {
            panel.close();
            showPreview();
        };
    }
    add('button', zh ? '关闭' : 'Close').onclick = () => panel.close();
    panel.onclose = () => panel.remove();
    panel.onkeydown = (event) => event.stopPropagation();
    document.body.append(panel);
    panel.showModal();
}
