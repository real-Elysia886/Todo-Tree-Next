import type { Snapshot, View } from '../src/inbox';

declare function acquireVsCodeApi(): {
    getState(): View | undefined;
    setState(state: View): void;
    postMessage(message: unknown): void;
};

const vscode = acquireVsCodeApi();
const zh = document.documentElement.lang.startsWith('zh');
const strings: Record<string, string> = Object.fromEntries(
    Object.entries({
        workspace: ['Workspace', '工作区'],
        changed: ['Changed files', '变更文件'],
        staged: ['Staged files', '暂存文件'],
        scope: ['Scan scope', '扫描范围'],
        refresh: ['Refresh this scope', '刷新当前范围'],
        stop: ['Stop scan', '停止扫描'],
        settings: ['Scan settings', '扫描设置'],
        review: ['Review staged', '审查暂存区'],
        engine: ['Scanner', '扫描器'],
        mode: ['Scan mode', '扫描模式'],
        mixed: ['Workspace + open files', '工作区和已打开文件'],
        only: ['Workspace only', '仅工作区'],
        opened: ['Open files', '已打开文件'],
        current: ['Current file', '当前文件'],
        size: ['Max file size (bytes)', '文件上限（字节）'],
        save: ['Save size', '保存上限'],
        total: ['All tasks', '全部任务'],
        urgent: ['High priority', '高优先级'],
        overdue: ['Overdue', '已逾期'],
        unassigned: ['Unassigned', '未分配'],
        priority: ['Priority', '优先级'],
        due: ['Due date', '截止日期'],
        file: ['File path', '文件路径'],
        order: ['Sort by', '排序方式'],
        results: ['Tasks', '任务列表'],
        apply: ['Filter tree', '同步到树'],
        copy: ['Copy list', '复制清单'],
        pin: ['Pin or unpin search', '收藏或取消收藏查询'],
        next: ['Next page', '下一页'],
        prev: ['Previous page', '上一页'],
        byTag: ['By tag', '标签分布'],
        trend: ['Tag lines · Git history', '标签行数 · Git 历史'],
        pinned: ['Saved searches', '收藏的查询'],
        noPins: ['Use the star in the search box to save a query here.', '点击搜索框内的星标，将常用查询收藏到这里。'],
        tips: ['Search syntax', '查询语法'],
        tip: [
            'Combine fields to narrow results. Repeat a field for alternatives. Use - to exclude.',
            '不同字段取交集，同一字段可多选。用减号排除匹配项。',
        ],
        search: ['Search tasks, owner:alice, label:api …', '搜索任务、owner:alice、label:api …'],
        files: ['files', '个文件'],
        busy: ['Scanning…', '扫描中…'],
        empty: ['No tasks in this scope', '当前范围没有任务'],
        noMatches: ['No tasks match this search', '没有符合条件的任务'],
        clear: ['Clear search', '清除搜索'],
        help: ['Add a TODO comment or change the scan scope.', '添加一条 TODO 注释，或切换扫描范围。'],
        sortHint: ['Overdue first, then P0–P3', '逾期优先，其次按 P0–P3 排序'],
        active: ['Tree filter', '树筛选'],
        noData: ['No data yet', '暂无数据'],
        cached: ['Last completed scan', '上次完成的扫描'],
    }).map(([key, pair]) => [key, pair[zh ? 1 : 0]])
);

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = el<HTMLInputElement>('query');
const order = el<HTMLSelectElement>('order');
const scope = el<HTMLSelectElement>('scope');
const size = el<HTMLInputElement>('size');
let state: Snapshot;
let timer: number | undefined;
let lastSent: View | undefined;

function post(command: string, value?: unknown) {
    vscode.postMessage({ command, value, revision: state?.revision });
}

function submit(page = 0) {
    window.clearTimeout(timer);
    timer = undefined;
    lastSent = { query: input.value, page, order: order.value as View['order'] };
    post('view', lastSent);
}

function search(query: string) {
    input.value = query;
    submit();
}

function control(id: string, label: string) {
    const target = el(id);
    target.title = label;
    target.setAttribute('aria-label', label);
}

function node<K extends keyof HTMLElementTagNameMap>(type: K, style = '', text = '') {
    const item = document.createElement(type);
    item.className = style;
    item.textContent = text;
    return item;
}
function svg(type: string, attrs: Record<string, string> = {}) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', type);
    for (const [name, value] of Object.entries(attrs)) element.setAttribute(name, value);
    return element;
}

function icon(name: string) {
    const root = svg('svg', { 'aria-hidden': 'true' });
    root.append(svg('use', { href: '#i-' + name }));
    return root;
}

const tone = (tag: string) =>
    (
        ({ FIXME: 'amber', BUG: 'red', TODO: 'blue', HACK: 'purple', '[x]': 'green', '[ ]': 'green' }) as Record<
            string,
            string
        >
    )[tag.toUpperCase().replace('[X]', '[x]')] || 'purple';

function renderStats() {
    const metrics = el('metrics');
    metrics.replaceChildren();
    for (const [key, name, color] of [
        ['total', 'list', 'green'],
        ['urgent', 'flag', 'amber'],
        ['overdue', 'clock', 'red'],
        ['unassigned', 'user', 'blue'],
    ] as const) {
        const query = key === 'total' ? '' : 'is:' + key;
        const metric = node('button', 'metric ' + color);
        metric.setAttribute('aria-pressed', String(state.query === query));
        metric.append(node('span', '', strings[key]), icon(name), node('strong', '', String(state.stats[key])));
        metric.onclick = () => search(state.query === query ? '' : query);
        metrics.append(metric);
    }

    const tags = el('tags');
    tags.replaceChildren();
    for (const [tag, count] of state.stats.tags) {
        const line = node('button', 'tagLine ' + tone(tag));
        const bar = svg('svg', { viewBox: '0 0 100 6', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
        bar.append(svg('rect', { width: String((count * 100) / state.stats.tags[0][1]), height: '6', rx: '3' }));
        line.append(node('span', 'tagName', tag || '—'), bar, node('span', '', String(count)));
        line.title = tag;
        line.onclick = () => search('tag:"' + tag + '"');
        tags.append(line);
    }
    if (!tags.childElementCount) tags.append(node('p', '', strings.noData));
    const pins = el('pins');
    pins.replaceChildren();
    for (const query of state.pins) pins.append(link(query));
    if (!state.pins.length) pins.append(node('p', '', strings.noPins));
}

function link(query: string) {
    const button = node('button', 'pinQuery', query);
    button.title = query;
    button.onclick = () => search(query);
    return button;
}

function renderHistory() {
    const points = state.trend;
    el('history').hidden = points.length < 2;
    if (points.length < 2) return;
    const chart = el('trend');
    const start = points[0],
        end = points[points.length - 1];
    const delta = end.count - start.count;
    chart.replaceChildren(node('strong', '', String(end.count)), node('span', 'delta', (delta > 0 ? '+' : '') + delta));
    const max = Math.max(...points.map((p) => p.count)),
        min = Math.min(...points.map((p) => p.count));
    const root = svg('svg', {
        viewBox: '0 0 200 64',
        preserveAspectRatio: 'none',
        role: 'img',
        'aria-label': points.map((p) => p.date + ' ' + p.count).join(', '),
    });
    const coordinates = points.map((p, i) => [
        (i * 196) / (points.length - 1) + 2,
        max === min ? 32 : 58 - (50 * (p.count - min)) / (max - min),
    ]);
    root.append(
        svg('polygon', {
            points: '2,64 ' + coordinates.join(' ') + ' 198,64',
            fill: 'currentColor',
            opacity: '.09',
            stroke: 'none',
        })
    );
    root.append(svg('polyline', { points: coordinates.join(' '), 'vector-effect': 'non-scaling-stroke' }));
    coordinates.forEach(([x, y], i) => {
        const circle = svg('circle', { cx: String(x), cy: String(y), r: '2', fill: 'var(--accent)' });
        const title = svg('title');
        title.textContent = points[i].date + ' · ' + points[i].count;
        circle.append(title);
        root.append(circle);
    });
    const dates = node('div', 'dateRange');
    dates.append(node('span', '', start.date), node('span', '', end.date));
    chart.append(root, dates);
}

function renderRows() {
    const rows = el('rows');
    rows.replaceChildren();
    for (const task of state.rows) {
        const button = node('button', task.done ? 'row done' : 'row');
        button.title = task.title + '\n' + task.file + ':' + task.line;
        const content = node('span', 'content');
        const title = task.title.replace(/(?:\s+(?:@[\p{L}\p{N}_.-]+|due:\d{4}-\d\d-\d\d|#[\p{L}\p{N}_-]+))+$/u, '');
        const meta = node('span', 'meta', task.file + ':' + task.line);
        if (task.labels?.length) meta.append(node('span', 'labels', task.labels.map((label) => '#' + label).join(' ')));
        content.append(node('span', 'title', title || task.title), meta);
        const side = node('span', 'side');
        if (task.owner) side.append(node('span', 'owner', '@' + task.owner));
        if (task.due) side.append(node('span', task.overdue ? 'late' : '', task.due));
        if (task.priority && task.priority !== 'none')
            side.append(
                node(
                    'span',
                    'priority ' + (['red', 'amber', 'blue', 'purple'][Number(task.priority[1])] || 'blue'),
                    task.priority
                )
            );
        button.append(node('span', 'badge ' + tone(task.tag), task.tag || '—'), content, side);
        button.onclick = () => post('open', task.id);
        rows.append(button);
    }
    if (!rows.childElementCount) {
        const empty = node('div', 'empty');
        empty.append(node('strong', '', state.busy ? strings.busy : state.query ? strings.noMatches : strings.empty));
        if (state.query) {
            const clear = node('button', '', strings.clear);
            clear.onclick = () => search('');
            empty.append(clear);
        } else if (!state.busy) empty.append(node('p', '', strings.help));
        rows.append(empty);
    }
}

function render(snapshot: Snapshot) {
    const focused = document.activeElement;
    const metricIndex = Array.from(el('metrics').children).indexOf(focused as Element);
    const rowIndex = Array.from(el('rows').children).indexOf(focused as Element);
    state = snapshot;
    if (timer === undefined && (!lastSent || lastSent.query === state.query)) {
        input.value = state.query;
        order.value = state.order;
        vscode.setState({ query: state.query, page: state.page, order: state.order });
    }
    scope.value = state.scope;
    el<HTMLSelectElement>('mode').value = state.mode;
    el<HTMLSelectElement>('engine').value = state.engine;
    if (focused !== size) size.value = String(state.maxFileSize);
    const workspace = [
        state.workspace,
        state.stats.files + ' ' + strings.files,
        state.busy ? strings.busy : state.elapsedMs === undefined ? '' : state.elapsedMs + ' ms',
    ]
        .filter(Boolean)
        .join('  ·  ');
    el('workspace').textContent = workspace;
    el('workspace').title = strings.cached + ' · ' + workspace;
    el('results').textContent = strings.results + ' · ' + state.count;
    el('range').textContent = state.count
        ? state.page * state.pageSize +
          1 +
          '–' +
          (state.page * state.pageSize + state.rows.length) +
          ' / ' +
          state.count
        : '';
    el<HTMLButtonElement>('prev').disabled = state.page === 0;
    el<HTMLButtonElement>('next').disabled = (state.page + 1) * state.pageSize >= state.count;
    el<HTMLButtonElement>('pin').disabled = !state.query.trim();
    el('pin').setAttribute('aria-pressed', String(state.pins.includes(state.query.trim())));
    el<HTMLButtonElement>('copy').disabled = !state.count || timer !== undefined || state.query !== input.value;
    el('apply').title = state.treeFilter ? strings.active + ' · ' + state.treeFilter : strings.apply;
    el('apply').setAttribute('aria-pressed', String(Boolean(state.treeFilter) && state.treeFilter === state.query));
    control('refresh', strings[state.busy ? 'stop' : 'refresh']);
    if (state.busy) el('refresh').textContent = '■';
    else el('refresh').replaceChildren(icon('refresh'));
    renderStats();
    renderHistory();
    renderRows();
    if (metricIndex >= 0) (el('metrics').children[metricIndex] as HTMLElement)?.focus({ preventScroll: true });
    if (rowIndex >= 0) (el('rows').children[rowIndex] as HTMLElement)?.focus({ preventScroll: true });
}

document.querySelectorAll<HTMLElement>('[data-t]').forEach((item) => {
    item.textContent = strings[item.dataset.t!];
});
for (const id of ['scope', 'refresh', 'settings', 'order', 'pin', 'apply', 'copy', 'prev', 'next'])
    control(id, strings[id]);
input.placeholder = strings.search;
input.setAttribute('aria-label', strings.search);
order.title = strings.sortHint;
for (const query of ['owner:alice -path:test', 'is:active label:api', 'due:today', 'tag:"[ ]"'])
    el('examples').append(link(query));
document.querySelectorAll<HTMLButtonElement>('button[data-command]').forEach((button) => {
    button.onclick = () => {
        if (timer !== undefined) submit();
        post(button.dataset.command!);
    };
});
input.oninput = () => {
    el<HTMLButtonElement>('copy').disabled = true;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => submit(), 120);
};
order.onchange = () => submit();
scope.onchange = () => post(scope.value === 'workspace' ? 'refresh' : scope.value);
el('refresh').onclick = () =>
    post(state?.busy ? 'stop' : state?.scope === 'workspace' ? 'refresh' : (state?.scope ?? 'refresh'));
el('settings').onclick = () => {
    el('options').hidden = !el('options').hidden;
    el('settings').setAttribute('aria-expanded', String(!el('options').hidden));
};
for (const id of ['mode', 'engine'])
    el<HTMLSelectElement>(id).onchange = () => post(id, el<HTMLSelectElement>(id).value);
el('save').onclick = () => {
    if (size.reportValidity()) post('size', size.valueAsNumber);
};
for (const id of ['prev', 'next'])
    el(id).onclick = () => {
        submit(state.page + (id === 'prev' ? -1 : 1));
        el('work').scrollIntoView({ block: 'start' });
    };
document.addEventListener('keydown', (event) => {
    if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return;
    if (event.key === '/' && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault();
        input.focus();
        input.select();
    }
    if (event.target === input) {
        if (event.key === 'Enter') submit();
        if (event.key === 'Escape') search('');
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            el('rows').querySelector('button')?.focus();
        }
    } else if (
        event.target instanceof HTMLButtonElement &&
        event.target.classList.contains('row') &&
        ['ArrowUp', 'ArrowDown'].includes(event.key)
    ) {
        event.preventDefault();
        const next = event.key === 'ArrowDown' ? event.target.nextElementSibling : event.target.previousElementSibling;
        if (next instanceof HTMLButtonElement) next.focus();
        else if (event.key === 'ArrowUp') input.focus();
    }
});
window.addEventListener('message', (event: MessageEvent<Snapshot>) => render(event.data));
post('ready', vscode.getState());
