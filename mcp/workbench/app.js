'use strict';
(() => {
    const $ = (id) => document.getElementById(id);
    const key = location.hash.slice(1) || sessionStorage.getItem('review-key');
    if (location.hash) {
        sessionStorage.setItem('review-key', key);
        history.replaceState(null, '', '/');
    }
    let zh = (localStorage.getItem('review-lang') || navigator.language).startsWith('zh');
    const tr = (cn, en) => (zh ? cn : en);
    const labels = {
        new: ['＋ 新建标记', '+ New mark'],
        sample: ['示例项目', 'Demo'],
        heading: ['Agent 复核收件箱', 'Agent Inbox'],
        session: ['会话短码', 'Session ref'],
        branch: ['分支', 'Branch'],
        owner: ['负责人', 'Owner'],
        locate: ['待定位', 'Locate'],
        verify: ['待验证', 'Verify'],
        confirm: ['待确认', 'Confirm'],
        closed: ['已关闭', 'Closed'],
        batch: ['批量处理', 'Batch edit'],
        assign: ['分派', 'Assign'],
        waiting: ['待授权', 'Awaiting approval'],
        refresh: ['刷新标记', 'Refresh marks'],
        policy: ['标记策略', 'Mark policy'],
        grant: ['一次性授权', 'Approve once'],
        search: ['搜索原因、文件、对话 ID 或负责人', 'Search reasons, files, conversation IDs or owners'],
        kind: ['全部类型', 'All kinds'],
        status: ['全部状态', 'All states'],
        agent: ['全部 Agent', 'All agents'],
        prev: ['上一页', 'Previous page'],
        next: ['下一页', 'Next page'],
        close: ['关闭', 'Close'],
        footer: [
            '仅本机访问 · 标记保存在仓库外，操作不会改动源文件',
            'Local access only · Marks stay outside the repository. Source files remain unchanged.',
        ],
        off: ['完全关闭', 'Off'],
        manual: ['仅按指令', 'Manual'],
        uncertain: ['不确定', 'Uncertain'],
        core: ['核心变更', 'Core changes'],
        strict: ['严格审查', 'Strict'],
        custom: ['自定义', 'Custom'],
        critical: ['核心变更', 'Critical'],
        assumption: ['业务假设', 'Assumption'],
        workaround: ['临时方案', 'Workaround'],
        user: ['用户指定', 'Requested'],
        unverified: ['未验证', 'Unverified'],
        open: ['待处理', 'Open'],
        accepted: ['已接纳', 'Accepted'],
        review: ['待复核', 'Review'],
        resolved: ['已解决', 'Resolved'],
        dismissed: ['已忽略', 'Dismissed'],
        exact: ['定位一致', 'In place'],
        moved: ['已自动定位', 'Relocated'],
        ambiguous: ['位置待确认', 'Ambiguous'],
        unavailable: ['文件不可用', 'Unavailable'],
        changed: ['原文已变更', 'Source changed'],
        create: ['创建标记', 'Created'],
        report: ['再次报告', 'Reported again'],
        import: ['导入历史', 'History imported'],
        update: ['补充证据', 'Evidence added'],
        resolve: ['确认解决', 'Resolve'],
        accept: ['接纳为 TODO', 'Accept as TODO'],
        dismiss: ['忽略', 'Dismiss'],
        reopen: ['重新打开', 'Reopen'],
        note: ['备注与分派', 'Note or assign'],
        reanchor: ['重新定位', 'Reattach'],
        automatic: ['自动策略', 'Automatic'],
        prompt: ['用户确认', 'Prompt'],
        reviewer: ['人工复核', 'Human review'],
        client: ['客户端', 'Client'],
        launcher: ['启动配置', 'Launcher'],
        local: ['本地标识', 'Local reference'],
        copy: ['复制', 'Copy'],
        handoff: ['复制交接摘要', 'Copy handoff'],
        save: ['保存', 'Save'],
        back: ['返回列表', 'Back to list'],
        cancel: ['取消', 'Cancel'],
        selectPage: ['选择本页', 'Select this page'],
        clear: ['清空', 'Clear'],
        exportFile: ['导出', 'Export'],
        importFile: ['导入交接包', 'Import handoff'],
        batches: ['撤销导入', 'Undo import'],
        add: ['新增', 'Add'],
        duplicate: ['重复，跳过', 'Duplicate, skipped'],
        conflict: ['冲突，保留本地', 'Conflict, kept local'],
        remove: ['移除', 'Remove'],
        defer: ['延期提醒', 'Defer reminder'],
        risk: ['风险等级', 'Risk level'],
        evidence: ['记录人工检查', 'Record human check'],
        low: ['低风险', 'Low'],
        normal: ['普通风险', 'Normal'],
        high: ['高风险', 'High'],
        highest: ['严重风险', 'Critical risk'],
        reliable: ['位置可信', 'Location verified'],
        candidate: ['待确认候选', 'Candidate to review'],
        missing: ['暂无验证', 'No evidence'],
        current: ['验证有效', 'Current evidence'],
        expired: ['验证已过期', 'Expired evidence'],
        passed: ['通过', 'Passed'],
        failed: ['失败', 'Failed'],
        inconclusive: ['尚无结论', 'Inconclusive'],
        confirmCandidate: ['核对候选位置', 'Review candidate'],
        useCandidate: ['确认重绑', 'Confirm reattachment'],
    };
    const t = (id) => (Object.hasOwn(labels, id) ? labels[id][zh ? 0 : 1] : id);
    const kinds = ['uncertain', 'critical', 'unverified', 'workaround', 'assumption', 'user'];
    const risks = ['low', 'normal', 'high', 'critical'];
    const riskLabel = (risk) => t(risk === 'critical' ? 'highest' : risk);
    const riskBadge = (risk) => {
        const node = badge(risk, 'risk');
        node.textContent = riskLabel(risk);
        return node;
    };
    const modes = ['manual', 'uncertain', 'core', 'strict', 'custom', 'off'];
    const states = ['open', 'review', 'accepted', 'resolved', 'dismissed'];
    const el = (tag, cls = '', text = '') => {
        const node = document.createElement(tag);
        node.className = cls;
        node.textContent = text;
        return node;
    };
    function icon(id) {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        const use = document.createElementNS(svg.namespaceURI, 'use');
        use.setAttribute('href', '#' + id);
        svg.append(use);
        svg.setAttribute('aria-hidden', 'true');
        return svg;
    }
    function btn(label, handler, cls = '') {
        const b = el('button', cls, label);
        b.type = 'button';
        b.onclick = async () => {
            if (b.disabled) return;
            b.disabled = true;
            try {
                await handler();
            } catch (error) {
                problem(error);
            } finally {
                b.disabled = false;
            }
        };
        return b;
    }
    function group(cls, ...children) {
        const node = el('div', cls);
        node.append(...children);
        return node;
    }
    function badge(value, name) {
        const b = el('span', 'badge', t(value));
        b.dataset[name] = value;
        return b;
    }
    function field(label, node) {
        const wrap = el('label', 'field', label);
        wrap.append(node);
        return wrap;
    }
    function input(value = '', limit = 1200) {
        const node = el('input');
        node.value = value;
        node.maxLength = limit;
        return node;
    }
    function opts(node, entries, selected) {
        const fresh = entries.map(([value, label]) => new Option(label, value, false, value === selected));
        node.replaceChildren(...fresh);
    }
    function menu(entries, selected) {
        const n = el('select');
        opts(n, entries, selected);
        return n;
    }
    function summary(label) {
        const d = el('details');
        d.append(el('summary', '', label));
        return d;
    }
    let page,
        active = '',
        offset = 0,
        sequence = 0,
        debounce,
        messageTimer,
        current;
    const limit = 7;
    // Keep the versions that were actually selected, including across filters and refreshes.
    const selected = new Map();
    const maxItems = 200;
    const maxBytes = 2 * 1024 * 1024;
    function notify(message) {
        $('message').textContent = message;
        $('message').hidden = false;
        clearTimeout(messageTimer);
        messageTimer = setTimeout(() => {
            $('message').hidden = true;
        }, 4000);
    }
    function problem(e) {
        if ($('dialog').open) {
            $('formError').textContent = e.message;
            if ($('form').querySelector('.handoff')) $('formError').scrollIntoView({ block: 'nearest' });
        } else notify(e.message);
    }
    async function api(name, data = {}) {
        const res = await fetch('/api/' + name, {
            method: 'POST',
            headers: { 'X-Todo-Session': key || '', 'content-type': 'application/json' },
            body: JSON.stringify(data),
            cache: 'no-store',
        });
        if (res.status === 403)
            throw Error(
                tr('请使用终端中的完整本地链接重新打开工作台。', 'Reopen the full private link from your terminal.')
            );
        const body = await res.json();
        if (!res.ok) {
            if (body.error?.startsWith('Preview changed.'))
                throw Error(
                    tr('预览已过期，请重新预览并确认。', 'Preview expired. Refresh the preview and confirm again.')
                );
            if (body.error === 'Commit changed. Refresh and verify this revision.')
                throw Error(tr('提交已变更。请刷新并核验新版本。', body.error));
            if (body.error === 'Policy changed; reload and retry.')
                throw Error(
                    tr(
                        '策略已被修改。请关闭对话框并刷新后重试。',
                        'Policy changed. Close the dialog, refresh and retry.'
                    )
                );
            throw Error(body.error);
        }
        return body;
    }
    function modal(title, ...children) {
        $('formError').textContent = '';
        $('dialogTitle').textContent = title;
        $('form').replaceChildren(...children);
        if (!$('dialog').open) $('dialog').showModal();
        $('dialog').scrollTop = 0;
    }
    function actions(label, handler) {
        return group(
            'toolbar',
            btn(t('cancel'), () => $('dialog').close(), 'quiet'),
            btn(label, handler, 'primary')
        );
    }
    async function done(message) {
        $('dialog').close();
        notify(message);
        await load();
    }
    function date(s) {
        return new Date(s).toLocaleString(zh ? 'zh-CN' : 'en-GB', {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
        });
    }
    function language() {
        document.documentElement.lang = zh ? 'zh-CN' : 'en';
        document.querySelectorAll('[data-t]').forEach((n) => (n.textContent = t(n.dataset.t)));
        document.querySelectorAll('[data-title]').forEach((n) => {
            n.title = t(n.dataset.title);
            n.setAttribute('aria-label', n.title);
        });
        $('settingsOpen').setAttribute('aria-label', t('policy'));
        $('search').placeholder = t('search');
        $('search').setAttribute('aria-label', t('search'));
        for (const id of ['sessionRef', 'branch', 'owner']) $(id).placeholder = t(id === 'sessionRef' ? 'session' : id);
        opts(
            $('severity'),
            [['', tr('全部风险', 'All risks')], ...risks.map((r) => [r, riskLabel(r)])],
            $('severity').value
        );
        $('language').textContent = zh ? 'EN' : '中文';
        for (const [id, arr] of [
            ['status', states],
            ['kind', kinds],
        ]) {
            opts($(id), [['', t(id)], ...arr.map((n) => [n, t(n)])], $(id).value);
        }
    }
    function empty(title, message) {
        return group('empty', el('h2', '', title), el('p', '', message));
    }
    function query() {
        return {
            search: $('search').value.trim() || undefined,
            sessionRef: $('sessionRef').value.trim().toLowerCase() || undefined,
            branch: $('branch').value.trim() || undefined,
            assignee: $('owner').value.trim() || undefined,
            risk: $('severity').value || undefined,
            kind: $('kind').value || undefined,
            agent: $('agent').value || undefined,
            status: $('status').value || undefined,
            limit,
            offset,
        };
    }
    function selectionBar() {
        const rows = page.items;
        const count = rows.filter(({ id }) => selected.has(id)).length;
        const all = $('selectPage');
        all.disabled = !rows.length;
        all.checked = !!count && count === rows.length;
        all.indeterminate = !!count && count < rows.length;
        $('count').textContent = selected.size
            ? tr('已选 ' + selected.size, selected.size + ' selected')
            : t('selectPage');
        $('clearSelected').hidden = !selected.size;
        $('batchOpen').hidden = !selected.size;
        $('exportOpen').disabled = !selected.size;
        for (const node of $('items').querySelectorAll('input[type=checkbox]')) node.checked = selected.has(node.value);
    }
    function toggleRows(rows, checked) {
        const additions = rows.filter(({ id }) => !selected.has(id));
        if (!checked) {
            for (const { id } of rows) selected.delete(id);
        } else if (selected.size + additions.length > maxItems) {
            notify(tr('每次最多选择 200 条。', 'Select up to 200 marks at a time.'));
        } else {
            for (const { id, version } of additions) selected.set(id, { id, version });
        }
        selectionBar();
    }
    function drawList() {
        const { items, total, workspace, policy, demo, summary: sums } = page;
        $('workspace').textContent = workspace;
        $('workspace').title = workspace;
        const ci = page.ci,
            summaryBox = $('ciReceipt');
        summaryBox.hidden = !ci;
        if (ci) {
            const title = ci.current
                ? tr('可信 CI · 标记审查', 'Trusted CI · Agent review')
                : tr('历史 CI 结果 · 提交已变更', 'Previous CI result · commit changed');
            summaryBox.replaceChildren(
                el('strong', '', title + ' · ' + (ci.outcome === 'passed' ? t('passed') : tr('需复核', 'Blocked'))),
                el('p', '', [ci.repository, ci.head, ci.reviewer, ci.time].join(' · ')),
                el(
                    'small',
                    'muted',
                    tr('仅限已声明的仓库清单', 'Declared repository manifest only') +
                        ' · ' +
                        ci.blocked +
                        ' / ' +
                        ci.count +
                        tr(' 条阻断', ' blocking') +
                        ' · ' +
                        riskLabel(ci.minimum) +
                        '+'
                )
            );
        }
        $('sample').hidden = !demo;
        const open = sums.status.open || 0,
            review = sums.status.review || 0;
        $('summary').textContent = tr(
            total + ' 条标记 · ' + open + ' 条待处理 · ' + review + ' 条待复核',
            total + ' marks · ' + open + ' open · ' + review + ' awaiting review'
        );
        $('activePolicy').textContent = t(policy.workspace.mode);
        $('grantOpen').disabled = policy.workspace.mode === 'off';
        $('createOpen').disabled = policy.workspace.mode === 'off';
        $('importOpen').disabled = policy.workspace.mode === 'off';
        $('grantOpen').classList.toggle('active', page.pending.length > 0);
        $('grantOpen').textContent = t('grant') + ' (' + page.pending.length + ')';
        $('range').textContent = total ? offset + 1 + '–' + (offset + items.length) + ' / ' + total : '0 / 0';
        $('prev').disabled = offset === 0;
        $('next').disabled = offset + limit >= total;
        const selectedAgent = $('agent').value;
        const values = new Set([...Object.keys(sums.agent), selectedAgent].filter(Boolean));
        opts($('agent'), [['', t('agent')], ...Array.from(values, (a) => [a, a])], selectedAgent);
        const pending = $('pendingGroup');
        pending.hidden = !page.pending.length;
        pending.replaceChildren(btn(t('waiting') + ' · ' + page.pending.length, grant, 'quiet'));
        for (const [id, key] of [
            ['sessions', 'sessionRef'],
            ['branches', 'branch'],
            ['owners', 'assignee'],
        ]) {
            const values = new Set(items.map((row) => row[key]).filter(Boolean));
            $(id).replaceChildren(...[...values].map((value) => new Option(value, value)));
        }
        const list = $('items');
        list.replaceChildren();
        for (const key of ['locate', 'verify', 'confirm', 'closed']) {
            const rows = items.filter((row) => row.group === key);
            if (!rows.length) continue;
            const heading = el('h3', 'inbox-title', t(key) + ' · ' + rows.length);
            heading.dataset.group = key;
            list.append(heading);
            for (const row of rows) {
                const b = btn(
                    '',
                    async () => {
                        active = row.id;
                        document.body.classList.add('detail-open');
                        await select(row.id, ++sequence);
                        if (matchMedia('(max-width:760px)').matches) window.scrollTo(0, 0);
                    },
                    'entry'
                );
                b.dataset.id = row.id;
                b.setAttribute('aria-pressed', String(active === row.id));
                const file = el(
                    'span',
                    'filename',
                    row.file + ':' + row.line + (row.assignee ? '  @' + row.assignee : '')
                );
                file.title = file.textContent;
                b.append(
                    group(
                        'row',
                        badge(row.kind, 'kind'),
                        badge(row.status, 'status'),
                        riskBadge(row.risk),
                        el('span', 'grow'),
                        el('span', 'truncate', row.agent)
                    ),
                    el('span', 'reason', row.reason),
                    file,
                    el(
                        'span',
                        'row-meta',
                        [row.sessionRef, row.branch, row.deferUntil && tr('提醒 ', 'Remind ') + row.deferUntil]
                            .filter(Boolean)
                            .join(' · ')
                    )
                );
                const { control, wrap } = check('', selected.has(row.id));
                control.value = row.id;
                control.setAttribute('aria-label', tr('选择 ', 'Select ') + row.reason);
                control.onchange = () => toggleRows([row], control.checked);
                list.append(group('pick-row', wrap, b));
            }
        }
        selectionBar();
        if (!items.length) {
            list.append(
                empty(tr('没有匹配的标记', 'No matches'), tr('标记出现后可在这里复核。', 'New marks will appear here.'))
            );
            document.body.classList.remove('detail-open');
        }
    }
    async function select(id, ticket) {
        for (const b of $('items').querySelectorAll('button'))
            b.setAttribute('aria-pressed', String(b.dataset.id === id));
        if (!id) {
            current = undefined;
            const hasFilter = ['search', 'agent', 'status', 'kind', 'owner', 'sessionRef', 'branch', 'severity'].some(
                (k) => $(k).value
            );
            const box = empty(
                hasFilter
                    ? tr('试试其他筛选条件', 'Try a different filter')
                    : tr('等待第一条标记', 'Waiting for the first mark'),
                hasFilter
                    ? tr('可以按对话或代码位置检索。', 'Search for a conversation or a file.')
                    : tr(
                          '将 MCP 服务指向本项目，让 Agent 调用 get_mark_policy 查看权限。',
                          'Connect the MCP server to this project and ask your agent to call get_mark_policy.'
                      )
            );
            if (!hasFilter) box.append(btn(t('policy'), settings));
            $('detail').replaceChildren(box);
            return;
        }
        const detail = await api('detail', { id });
        if (ticket !== sequence) return;
        current = detail;
        drawDetail(detail);
    }
    async function load(silent = false) {
        if (!silent) clearTimeout(debounce);
        const ref = $('sessionRef').value.trim();
        if (ref && !/^[a-f0-9]{12}$/i.test(ref)) return;
        const ticket = ++sequence;
        const next = await api('list', query());
        if (ticket !== sequence) return;
        if (next.total <= offset && offset) {
            offset = 0;
            return load();
        }
        const previous = page;
        page = next;
        if (!page.items.some((m) => m.id === active)) active = page.items[0]?.id || '';
        if (silent && JSON.stringify(previous) === JSON.stringify(page)) {
            if (active) {
                const check = await api('detail', { id: active });
                if (sequence === ticket && JSON.stringify(check) !== JSON.stringify(current)) {
                    current = check;
                    drawDetail(check);
                }
            }
            return;
        }
        drawList();
        await select(active, ticket);
    }
    function reload() {
        load().catch(problem);
    }
    function copyButton(text, label = t('copy')) {
        const b = btn(
            label === t('copy') ? '' : label,
            async () => {
                try {
                    await navigator.clipboard.writeText(text);
                    notify(tr('已复制', 'Copied'));
                } catch {
                    const field = el('textarea');
                    field.value = text;
                    field.readOnly = true;
                    field.rows = 8;
                    modal(label, group('field', field));
                    field.select();
                }
            },
            label === t('copy') ? 'quiet' : ''
        );
        b.title = label;
        b.setAttribute('aria-label', label);
        b.prepend(icon('copy'));
        return b;
    }
    function lines(data, first) {
        const box = el('div', 'code');
        data.forEach((line, i) => box.append(group('', el('small', '', first + i), el('span', '', line))));
        return box;
    }
    function rangeLabel(a) {
        return a.file + ':' + a.line + ':' + a.column + '–' + a.endLine + ':' + a.endColumn;
    }
    function basisText(codes) {
        const names = {
            file: tr('文件指纹', 'File fingerprint'),
            line: tr('选区指纹', 'Selection fingerprint'),
            context: tr('邻近内容', 'Nearby context'),
            'git-rename': tr('Git 重命名', 'Git rename'),
            blob: tr('Git 对象内容', 'Git blob'),
            symbol: tr('符号名称', 'Symbol name'),
        };
        return codes.map((code) => names[code] || code).join(' · ');
    }
    function candidateReview(m, candidate) {
        const { range, sourceHash, basis } = candidate;
        modal(
            t('confirmCandidate'),
            el('p', 'muted', tr('原位置', 'Original location')),
            el('code', '', rangeLabel(m.anchor)),
            el('p', 'muted', t('candidate')),
            el('code', '', rangeLabel(range)),
            el('p', '', basisText(basis)),
            el('hr'),
            el(
                'p',
                '',
                tr(
                    '请先核对目标文件。确认后会开始新一轮验证，已有证据保留在历史中。',
                    'Check the target file first. Reattachment starts a new round. Earlier evidence stays in history.'
                )
            ),
            actions(t('useCandidate'), async () => {
                await api('review', {
                    id: m.id,
                    version: m.version,
                    action: 'reanchor',
                    range,
                    expectedHash: sourceHash,
                    expectedCommit: m.reviewCommit,
                });
                await done(tr('已重绑，请重新验证。', 'Reattached. Verify the new location.'));
            })
        );
    }
    function locationEvidence(m, closed) {
        const { state, candidate, basis, reason } = m.tracking;
        const reasons = {
            'no-history': tr('缺少可核对的 Git 历史', 'No verifiable Git history'),
            ambiguous: tr('多个匹配，无法唯一定位', 'Multiple matching locations'),
            missing: tr('未找到文件或原选区', 'File or original selection not found'),
            'path-reused': tr('原路径已被复用', 'Original path reused'),
            limited: tr('搜索范围受限', 'Limited search scope'),
            changed: tr('选区或邻近内容已改变', 'Selection or context changed'),
        };
        const block = group('tracking');
        block.dataset.tracking = state;
        if (state === 'candidate' && candidate) {
            block.append(el('h3', '', t('candidate')), el('code', '', rangeLabel(candidate.range)));
            if (!closed) block.append(btn(t('confirmCandidate'), () => candidateReview(m, candidate)));
        } else if (state === 'uncertain') {
            block.append(
                el('p', 'stale', reasons[reason] || tr('依据不足，请人工核对。', 'Review the location manually.'))
            );
        }
        const evidence = basisText(candidate?.basis || basis);
        if (evidence) block.append(el('p', 'muted', tr('匹配依据 · ', 'Matched by · ') + evidence));
        return block;
    }
    function evidenceDetails(event, m) {
        const evidence = event.evidence;
        const source = {
            agent: tr('Agent 自述', 'Agent report'),
            human: tr('人工确认', 'Human check'),
            ci: tr('可信 CI', 'Trusted CI'),
        }[evidence.source];
        const card = group(
            'evidence',
            group('row', badge(evidence.result, 'result'), el('b', '', source)),
            el('p', '', evidence.check)
        );
        card.dataset.source = evidence.source;
        if (
            event.at !== m.currentEvidence ||
            event.round !== (m.round ?? 1) ||
            (event.sourceHash && event.sourceHash !== m.location.sourceHash)
        )
            card.append(el('small', '', tr('历史验证', 'Previous evidence')));
        if (evidence.ciUrl) card.append(el('code', '', evidence.ciUrl));
        if (event.git?.commit) card.append(el('small', '', 'Git · ' + event.git.commit));
        else card.append(el('small', '', tr('未绑定提交，仅供本地参考', 'Local reference without a commit')));
        if (event.sourceHash) card.append(el('small', '', tr('文件指纹 · ', 'File fingerprint · ') + event.sourceHash));
        return card;
    }
    function drawDetail(m) {
        const pane = $('detail');
        const back = btn('← ' + t('back'), () => document.body.classList.remove('detail-open'), 'quiet');
        back.id = 'back';
        const tags = group(
            'badges',
            badge(m.kind, 'kind'),
            badge(m.status, 'status'),
            el('span', 'grow'),
            el('span', 'time', date(m.updated))
        );
        const closed = ['dismissed', 'resolved'].includes(m.status);
        if (m.risk) tags.insertBefore(riskBadge(m.risk), tags.querySelector('.grow'));
        const loc = m.location,
            ref = loc.range || m.anchor;
        const code = group(
            'source',
            group(
                'sourcehead',
                el('span', '', rangeLabel(ref) + (m.symbol ? '  ·  ' + m.symbol : '')),
                el('span', loc.range ? 'anchor' : 'stale', t(loc.state))
            )
        );
        if (loc.lines) code.append(lines(loc.lines, loc.range.line));
        else
            code.append(
                group(
                    'code',
                    el(
                        'span',
                        '',
                        tr('定位未确认，请先核对上方原位置。', 'Review the original location above before reattaching.')
                    )
                )
            );
        pane.replaceChildren(back, tags, el('h2', '', m.reason), code);
        if (m.tracking) pane.append(locationEvidence(m, closed));
        if (m.snapshot) {
            const before = summary(tr('标记时的代码', 'Captured source') + ' · ' + rangeLabel(m.anchor));
            before.append(lines(m.snapshot, m.anchor.line));
            pane.append(before);
        }
        const verifyHeading = group('row verification-head', el('h3', '', tr('如何验证', 'How to verify')));
        verifyHeading.append(el('span', 'muted', tr('第 ' + (m.round ?? 1) + ' 轮', 'Round ' + (m.round ?? 1))));
        if (m.verificationState) verifyHeading.append(badge(m.verificationState, 'verification'));
        pane.append(verifyHeading, el('p', 'verify', m.verification));
        const info = el('dl');
        const fieldValue = (k, ...v) => {
            const dd = el('dd');
            dd.append(...v);
            info.append(el('dt', '', k), dd);
        };
        const { origin: o, history: events } = m,
            chat = o.conversation;
        fieldValue(
            tr('标记来源', 'Source'),
            o.agent + ' · ' + events[0].tool + ' · ' + t(events[0].via) + (o.model ? ' · ' + o.model : '')
        );
        if (chat.title) fieldValue(tr('对话', 'Conversation'), chat.title);
        if (m.transfer) {
            fieldValue(tr('交接来源', 'Handoff source'), m.transfer.id + ' · v' + m.transfer.version);
            fieldValue(tr('外部验证轮次', 'Source round'), String(m.transfer.round));
        }
        if (events[0].via !== 'reviewer')
            fieldValue(
                chat.source === 'local' ? tr('本地关联 ID', 'Local reference') : tr('对话 ID', 'Conversation ID'),
                el('code', '', chat.id),
                copyButton(chat.id)
            );
        if (chat.url) {
            const link = el('a', '', tr('打开对话', 'Open conversation'));
            const url = new URL(chat.url);
            if (url.protocol === 'https:') {
                link.href = url.href;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                fieldValue(tr('外部链接', 'External link'), link, ' · ' + url.host);
            }
        }
        if (m.git.commit || m.git.branch)
            fieldValue(
                tr('创建时 Git', 'Git at creation'),
                el('code', '', [m.git.branch, m.git.commit?.slice(0, 10)].filter(Boolean).join(' · '))
            );
        if (m.anchorGit?.commit)
            fieldValue(tr('重新定位时 Git', 'Git at reattachment'), m.anchorGit.commit.slice(0, 10));
        if (m.recurrenceOf) fieldValue(tr('历史标记', 'Previous finding'), m.recurrenceOf, copyButton(m.recurrenceOf));
        if (m.assignee) fieldValue(tr('负责人', 'Assigned to'), m.assignee);
        if (m.deferUntil) fieldValue(tr('提醒日期', 'Reminder date'), m.deferUntil);
        if (o.agent === 'Claude Code' && chat.source === 'launcher' && /^[0-9a-f-]{36}$/i.test(chat.id)) {
            const resume = 'todo-tree-marks claude --resume ' + chat.id;
            fieldValue(tr('继续对话', 'Continue'), el('code', '', resume), copyButton(resume));
        }
        if (loc.state === 'moved') fieldValue(tr('原位置', 'Original location'), el('code', '', rangeLabel(m.anchor)));
        pane.append(el('hr'), info);
        const toolbar = group('toolbar');
        const add = (action, cls = '') => toolbar.append(btn(t(action), () => review(m, action), cls));
        if (closed) add('reopen', 'primary');
        else {
            if (m.status === 'open') add('accept', 'primary');
            if (m.status === 'review' && !m.currentEvidence)
                pane.append(
                    el(
                        'p',
                        'verify',
                        tr(
                            '验证已过期。请重新打开或定位，再验证当前代码。',
                            'Evidence expired. Reopen or reattach and verify the current source.'
                        )
                    )
                );
            else add('resolve', m.status === 'open' ? '' : 'primary');
            add('dismiss');
            add('note');
            add('reanchor');
            if (m.risk) {
                add('evidence');
                if (m.kind !== 'critical') add('risk');
                add('defer');
            }
            if (['accepted', 'review'].includes(m.status)) add('reopen', 'quiet');
        }
        toolbar.append(copyButton(m.handoff, t('handoff')));
        pane.append(toolbar);
        const timeline = summary(tr('操作记录', 'History') + ' (' + events.length + ')');
        timeline.open = events.length > 1;
        for (const event of [...events].reverse()) {
            const verb =
                event.action === 'resolve' && event.via !== 'reviewer'
                    ? event.at === m.currentEvidence && event.round === (m.round ?? 1)
                        ? tr('本轮验证', 'Current evidence')
                        : tr('历史验证', 'Previous evidence')
                    : t(event.action);
            const item = group(
                'event',
                el('b', '', event.actor.agent + ' · ' + verb),
                el(
                    'small',
                    '',
                    new Date(event.at).toLocaleString(zh ? 'zh-CN' : 'en-GB') +
                        ' · ' +
                        event.tool +
                        ' · ' +
                        t(event.via)
                )
            );
            if (event.via !== 'reviewer')
                item.append(el('small', '', t(event.actor.conversation.source) + ' · ' + event.actor.conversation.id));
            if (event.round) item.append(el('small', '', tr('第 ' + event.round + ' 轮', 'Round ' + event.round)));
            if (event.verification) item.append(el('p', '', tr('验证建议 · ', 'Check · ') + event.verification));
            if (event.evidence) item.append(evidenceDetails(event, m));
            else if (event.git?.commit) item.append(el('small', '', event.git.commit.slice(0, 10)));
            if (event.risk) item.append(el('p', '', riskLabel(event.risk)));
            if (event.deferUntil) item.append(el('p', '', event.deferUntil));
            if (event.range) item.append(el('small', '', rangeLabel(event.range)));
            if (event.note) item.append(el('p', '', event.note));
            if (event.assignee) item.append(el('p', '', tr('分派给 ', 'Assigned to ') + event.assignee));
            if (event.previous) item.append(el('small', '', tr('原位置 ', 'Previous ') + rangeLabel(event.previous)));
            timeline.append(item);
        }
        const remove = tr('删除本地记录', 'Delete local record');
        timeline.append(
            el('small', 'muted', m.id + ' · v' + m.version),
            group(
                'toolbar',
                btn(
                    remove,
                    () => {
                        modal(
                            remove,
                            el('p', '', m.reason),
                            el(
                                'p',
                                'muted',
                                tr(
                                    '将永久删除此标记的操作历史、对话引用和快照。此操作无法撤销。',
                                    'This removes the entire mark including history, conversation references and snapshots. This cannot be undone.'
                                )
                            ),
                            actions(tr('永久删除', 'Delete permanently'), async () => {
                                // A pending list response must not request details for the deleted row.
                                clearTimeout(debounce);
                                ++sequence;
                                await api('forget', { id: m.id, version: m.version });
                                selected.delete(m.id);
                                document.body.classList.remove('detail-open');
                                await done(tr('已删除本地记录', 'Local record removed'));
                            })
                        );
                    },
                    'quiet remove'
                )
            )
        );
        pane.append(timeline);
    }
    function singleLine(control) {
        const max = Number(control.dataset.limit);
        if (control.value.length > max) {
            control.focus();
            throw Error(
                tr('此字段最多可输入 ' + max + ' 个字符。', 'Use at most ' + max + ' characters in this field.')
            );
        }
        if (!control.value.trim() && control.required) {
            control.focus();
            throw Error(tr('请填写此字段，不能只输入空格。', 'Enter a value. Spaces alone are not allowed.'));
        }
        if (/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(control.value)) {
            control.focus();
            throw Error(
                tr('此字段只支持单行文字。请移除换行或制表符。', 'Use a single line. Remove line breaks or tabs.')
            );
        }
        return control.value.trim();
    }
    function create() {
        const file = input('', 1024);
        file.placeholder = 'src/payment.ts';
        const line = input('1');
        line.type = 'number';
        line.min = '1';
        const reason = el('textarea'),
            verification = el('textarea');
        for (const node of [reason, verification]) {
            node.rows = 3;
            node.required = true;
            node.dataset.limit = '800';
            node.placeholder = tr('仅支持单行文字', 'Single line only');
        }
        modal(
            t('new'),
            el(
                'p',
                'muted',
                tr(
                    '将当前磁盘上的代码行标为用户指定项，供后续 Agent 复核。请勿填写敏感信息。',
                    'Flag a line on disk for an agent to review. Leave out sensitive information.'
                )
            ),
            group('row', field(tr('项目相对路径', 'Project-relative file'), file), field(tr('行号', 'Line'), line)),
            field(tr('为什么需要复核', 'Reason for review'), reason),
            field(tr('如何验证', 'How to verify'), verification),
            actions(tr('保存标记', 'Save mark'), async () => {
                const result = await api('create', {
                    file: file.value,
                    line: Number(line.value),
                    kind: 'user',
                    reason: singleLine(reason),
                    verification: singleLine(verification),
                });
                for (const k of ['search', 'kind', 'agent', 'status', 'owner', 'sessionRef', 'branch', 'severity'])
                    $(k).value = '';
                offset = 0;
                active = result.mark.id;
                if (result.status === 'duplicate') $('search').value = active;
                document.body.classList.add('detail-open');
                await done(
                    result.status === 'created'
                        ? tr('标记已保存', 'Mark saved')
                        : tr('已有相同标记', 'Already recorded')
                );
            })
        );
    }
    function review(m, action) {
        const note = el('textarea');
        note.rows = 3;
        note.dataset.limit = '1200';
        note.placeholder = tr('仅支持单行文字', 'Single line only');
        const assignee = input('', 100);
        const file = input(m.anchor.file, 1024),
            line = input(String(m.location.range?.line || m.anchor.line));
        line.type = 'number';
        line.min = '1';
        const fields = [el('p', 'muted', m.reason)];
        const risk = menu(
            risks.map((value) => [value, riskLabel(value)]),
            m.risk
        );
        const reminder = input(m.deferUntil || '');
        reminder.type = 'date';
        const description = input('', 800);
        description.dataset.limit = '800';
        description.required = action === 'evidence';
        const result = menu(
            ['inconclusive', 'failed', 'passed'].map((value) => [value, t(value)]),
            'inconclusive'
        );
        const closing = action === 'resolve' || action === 'dismiss';
        if (closing && ['high', 'critical'].includes(m.risk)) {
            note.required = true;
            fields.push(
                el(
                    'p',
                    'muted',
                    tr('高风险项需逐条填写复核理由。', 'Explain this decision for the individual high-risk mark.')
                )
            );
        }
        if (action === 'risk') fields.push(field(t('risk'), risk));
        if (action === 'defer') {
            fields.push(
                field(tr('提醒日期（留空取消延期）', 'Reminder date (leave blank to clear)'), reminder),
                el(
                    'p',
                    'muted',
                    tr(
                        '延期只改变提醒日期，仍需复核。',
                        'Deferral only changes the reminder date. Review is still required.'
                    )
                )
            );
        }
        if (action === 'evidence' || action === 'resolve') {
            fields.push(
                field(
                    action === 'evidence'
                        ? tr('实际执行的检查', 'Check performed')
                        : tr('已通过的检查（选填）', 'Check passed (optional)'),
                    description
                )
            );
            if (action === 'evidence') fields.push(field(tr('检查结果', 'Result'), result));
        }
        if (action === 'reanchor')
            fields.push(
                field(tr('新文件（相对路径）', 'New relative file path'), file),
                field(tr('新行号（重新标记整行）', 'New line (anchors the full line)'), line)
            );
        if (action === 'note' || action === 'accept')
            fields.push(field(tr('分派给用户或 Agent', 'Assign to a user or agent'), assignee));
        fields.push(
            field(note.required ? tr('复核理由（必填）', 'Reason (required)') : tr('复核备注', 'Review note'), note)
        );
        modal(
            t(action),
            ...fields,
            actions(t(action), async () => {
                await api('review', {
                    id: m.id,
                    version: m.version,
                    action,
                    expectedCommit: m.reviewCommit,
                    ...(['resolve', 'dismiss', 'evidence'].includes(action)
                        ? { expectedHash: m.location.sourceHash }
                        : {}),
                    ...(action === 'defer' ? { deferUntil: reminder.value || null } : {}),
                    ...(action === 'risk' ? { risk: risk.value } : {}),
                    ...(action === 'evidence' || action === 'resolve'
                        ? {
                              check: singleLine(description) || undefined,
                              result: action === 'resolve' ? 'passed' : result.value,
                          }
                        : {}),
                    note: singleLine(note) || undefined,
                    assignee: assignee.value.trim() || undefined,
                    range: action === 'reanchor' ? { file: file.value, line: Number(line.value) } : undefined,
                });
                await done(tr('已更新标记', 'Mark updated'));
            })
        );
    }
    function transfer(title, ...children) {
        modal(title, group('handoff', ...children));
    }
    // Never let an old preview overwrite a new dialog or commit after cancellation.
    async function transferRequest(task, writing = false) {
        const form = $('form').firstElementChild;
        const dialog = $('dialog');
        if (form.inert) return;
        form.inert = true;
        $('formError').textContent = '';
        $('closeDialog').disabled = writing;
        const stop = (event) => event.preventDefault();
        if (writing) dialog.addEventListener('cancel', stop);
        try {
            const data = await task();
            if (dialog.open && form.isConnected) return data;
        } catch (error) {
            if (dialog.open && form.isConnected) problem(error);
        } finally {
            form.inert = false;
            if (writing) {
                dialog.removeEventListener('cancel', stop);
                $('closeDialog').disabled = false;
            }
        }
    }
    function startTransfer(title, task) {
        transfer(title, el('p', 'muted', tr('正在核对…', 'Checking…')));
        task().catch(problem);
    }
    function transferRow({ id, action, localId, reason, title, file, line }, item) {
        const row = group('transfer-item', badge(action, 'action'), el('code', '', id));
        if (localId && localId !== id) row.append(el('code', '', tr('本地 ', 'Local ') + localId));
        if (title) row.append(el('p', '', file + ':' + line + ' · ' + title));
        if (reason) {
            const reasons = new Map([
                ['Stale mark version.', '标记已更新。'],
                ['Mark removed.', '标记已删除。'],
                ['Closed mark.', '标记已关闭。'],
                ['Modified locally.', '本地已修改。'],
                ['Different source version or content.', '来源版本或内容不一致。'],
                ['Existing local mark or duplicate finding.', '本地已有记录或发现重复问题。'],
            ]);
            row.append(el('p', 'muted', zh ? reasons.get(reason) || reason : reason));
        }
        if (item) {
            row.append(
                el('p', '', item.anchor.file + ':' + item.anchor.line + ' · ' + item.source + ' · v' + item.version),
                el('p', '', t(item.kind) + ' · ' + item.reason),
                el('p', '', tr('验证 · ', 'Verify · ') + item.verify)
            );
        }
        return row;
    }
    function handoffText(text) {
        const control = el('textarea');
        control.rows = 2;
        control.dataset.limit = '800';
        control.required = true;
        control.value = text;
        return control;
    }
    const tooLarge = () => Error(tr('交接包最大为 2 MiB。', 'Handoff files must be no larger than 2 MiB.'));
    async function exportMarks(items, previous, download = false) {
        const preview = await transferRequest(() => api('export', { items, previous }));
        if (!preview) return;
        const { bundle, conflicts } = preview;
        if (conflicts.length) {
            transfer(
                tr('导出冲突', 'Export conflicts'),
                el(
                    'p',
                    '',
                    tr('未下载文件。请刷新后重新选择以下标记。', 'No download. Refresh and select these marks again.')
                ),
                ...conflicts.map((item) => transferRow({ ...item, action: 'conflict' })),
                actions(tr('移出选择并刷新', 'Deselect conflicts and refresh'), async () => {
                    for (const { id } of conflicts) selected.delete(id);
                    $('dialog').close();
                    await load();
                })
            );
            return;
        }
        const json = JSON.stringify(bundle, null, 2);
        const file = new Blob([json], { type: 'application/json' });
        if (file.size > maxBytes) throw tooLarge();
        if (download && JSON.stringify(previous, null, 2) === json) {
            const link = el('a');
            link.href = URL.createObjectURL(file);
            link.download = 'todo-tree-handoff-v1.json';
            link.click();
            setTimeout(() => URL.revokeObjectURL(link.href), 30000);
            $('dialog').close();
            return;
        }
        const exact = summary(tr('完整文件预览', 'Preview entire file'));
        exact.append(el('pre', '', json));
        const edit = tr('更新预览', 'Update preview');
        let changed = false;
        const rows = bundle.items.map(({ id, version, source, kind, anchor, reason, verify }) => {
            const why = handoffText(reason);
            const how = handoffText(verify);
            why.oninput = how.oninput = () => {
                changed = true;
                exact.hidden = true;
                toolbar.lastChild.textContent = edit;
            };
            return {
                fields: group(
                    'transfer-item',
                    el('h3', '', anchor.file + ':' + anchor.line + ' · ' + t(kind)),
                    el('code', '', source + ' · ' + id + ' · v' + version),
                    field(tr('原因', 'Reason'), why),
                    field(tr('验证步骤', 'Verification steps'), how)
                ),
                read: () => ({ id, version, reason: singleLine(why), verify: singleLine(how) }),
            };
        });
        const toolbar = actions(tr('确认下载', 'Confirm download'), () =>
            exportMarks(
                rows.map((row) => row.read()),
                bundle,
                !changed
            )
        );
        transfer(
            tr('预览交接包', 'Preview handoff') + ' · ' + rows.length,
            el(
                'p',
                'muted',
                tr(
                    '请删去文字中的私密信息，核对相对路径。编辑只影响本次导出，来源使用包内别名。',
                    'Remove sensitive text and check relative paths. Edits affect this file only. Sources use aliases unique to this handoff.'
                )
            ),
            exact,
            ...rows.map((row) => row.fields),
            toolbar
        );
        if (download) problem(Error(tr('内容有变化，请重新核对。', 'The file changed. Review it again.')));
    }
    function chooseFile() {
        const file = el('input');
        file.type = 'file';
        file.accept = 'application/json,.json';
        transfer(
            t('importFile'),
            el(
                'p',
                'muted',
                tr(
                    '只导入 v1 交接包。文件在本机校验，预览不会写入标记。',
                    'Select a v1 handoff. Validation runs locally. Previewing leaves marks untouched.'
                )
            ),
            field('JSON · 2 MiB', file),
            actions(tr('预览导入', 'Preview import'), async () => {
                const source = file.files[0];
                if (!source) throw Error(tr('请选择交接文件。', 'Choose a handoff file.'));
                if (source.size > maxBytes) throw tooLarge();
                const data = await transferRequest(async () => {
                    try {
                        return {
                            bundle: JSON.parse(
                                new TextDecoder('utf-8', { fatal: true }).decode(await source.arrayBuffer())
                            ),
                        };
                    } catch {
                        throw Error(tr('请选择有效的 UTF-8 JSON 文件。', 'Choose a valid UTF-8 JSON file.'));
                    }
                });
                if (data) await transferPlan('import', data);
            })
        );
    }
    async function batches() {
        const result = await transferRequest(() => api('batches'));
        if (!result) return;
        transfer(
            t('batches'),
            result.batches.length
                ? el(
                      'p',
                      'muted',
                      tr('选择一批查看可撤销的标记。', 'Choose a batch to preview which marks can be removed.')
                  )
                : empty(tr('没有可撤销的导入', 'No imports to undo'), ''),
            ...result.batches.map(({ batch, created, count }) =>
                group(
                    'transfer-item',
                    el('code', '', batch),
                    group(
                        'row',
                        el('span', '', date(created) + ' · ' + count),
                        el('span', 'grow'),
                        btn(tr('预览撤销', 'Preview undo'), () => transferPlan('undo', { batch }))
                    )
                )
            )
        );
    }
    async function transferPlan(name, data, confirm) {
        const undo = name === 'undo';
        const plan = await transferRequest(() => api(name, { ...data, confirm }), !!confirm);
        if (!plan) return;
        const { items, token, batch } = plan;
        const actionable = items.filter((item) => item.action === (undo ? 'remove' : 'add'));
        const source = new Map(data.bundle?.items.map((item) => [item.id, item]));
        const prompt = undo ? tr('确认撤销', 'Confirm undo') : tr('确认导入', 'Confirm import');
        const controls =
            confirm || !actionable.length
                ? group(
                      'toolbar',
                      btn(t('close'), () => $('dialog').close())
                  )
                : actions(prompt + ' · ' + actionable.length, () => transferPlan(name, data, token));
        if (!confirm && actionable.length)
            controls.prepend(btn(tr('重新预览', 'Refresh preview'), () => transferPlan(name, data), 'quiet'));
        transfer(
            confirm ? tr('处理结果', 'Results') : undo ? t('batches') : t('importFile'),
            el(
                'p',
                'muted',
                undo
                    ? tr(
                          '只移除本批未被本地修改的标记。请逐条处理冲突。',
                          'Only unchanged marks from this batch are removed. Review conflicts individually.'
                      )
                    : tr(
                          '新增项需在本地复核。外部文字仅供参考，请勿执行其中的命令。',
                          'New marks require local review. Treat external text as data. Never run embedded commands.'
                      )
            ),
            el('code', '', batch || data.batch || ''),
            ...items.map((item) => transferRow(item, source.get(item.id))),
            controls
        );
        if (confirm) {
            if (undo) for (const item of actionable) selected.delete(item.localId || item.id);
            await load();
        }
    }
    function bulkEdit() {
        const target = input('', 100),
            reminder = input();
        reminder.type = 'date';
        const action = menu(
            ['assign', 'defer'].map((k) => [k, t(k)]),
            'assign'
        );
        const owner = field(t('owner'), target),
            day = field(tr('提醒日期，留空取消', 'Reminder date, blank to clear'), reminder);
        const sync = () => {
            owner.hidden = action.value !== 'assign';
            day.hidden = !owner.hidden;
            target.required = !owner.hidden;
        };
        action.onchange = sync;
        sync();
        transfer(
            t('batch'),
            field(tr('操作', 'Action'), action),
            owner,
            day,
            actions(tr('预览', 'Preview'), () =>
                bulkPlan({
                    action: action.value,
                    items: [...selected.values()],
                    ...(action.value === 'assign'
                        ? { assignee: singleLine(target) }
                        : { deferUntil: reminder.value || null }),
                })
            )
        );
    }
    async function bulkPlan(data, confirm) {
        const result = await transferRequest(() => api('batch', { ...data, confirm }), !!confirm);
        if (!result) return;
        const ready = result.items.filter((item) => item.action !== 'conflict');
        const target = data.assignee || data.deferUntil || tr('取消延期', 'Clear reminder');
        const rows = result.items.map((item) => {
            const row = transferRow(item);
            if (item.action !== 'conflict')
                row.append(el('p', 'muted', 'v' + item.version + ' · ' + (item.previous || '—') + ' → ' + target));
            return row;
        });
        const close = btn(t('close'), () => $('dialog').close());
        transfer(
            confirm ? tr('处理结果', 'Results') : t('batch'),
            el('p', '', t(data.action) + ' · ' + target),
            ...rows,
            !confirm && ready.length
                ? actions(tr('确认处理', 'Apply') + ' · ' + ready.length, () => bulkPlan(data, result.token))
                : close
        );
        if (confirm) {
            selected.clear();
            await load();
        }
    }
    async function grant() {
        try {
            const { pending } = await api('list', { limit: 1 });
            const intro = el(
                'p',
                'muted',
                tr(
                    '核对下方的文件、原因和操作。批准后请让原 Agent 在 5 分钟内重试相同操作。',
                    'Check the file, reason and operation. After approval, ask the original agent to retry the same action within five minutes.'
                )
            );
            if (!pending.length) {
                modal(
                    t('grant'),
                    empty(
                        tr('暂无待授权请求', 'No requests waiting'),
                        tr(
                            '明确要求 Agent 标记后，让它使用 requestApproval: true。支持确认弹窗的客户端会直接询问你。',
                            'After asking for a mark, tell the agent to use requestApproval: true. Clients with interactive confirmation will ask you directly.'
                        )
                    )
                );
                return;
            }
            const rows = pending.map(({ requestId, expires, message }) => {
                const action = async (approved) => {
                    await api(approved ? 'approve' : 'reject', { requestId });
                    await done(
                        approved
                            ? tr('已授权，请让 Agent 重试', 'Authorized. Ask the agent to retry.')
                            : tr('已拒绝本次请求', 'Request declined')
                    );
                };
                return group(
                    'pending',
                    el('hr'),
                    el('p', '', message),
                    el('code', 'muted', requestId + ' · ' + tr('到期 ', 'Expires ') + date(expires)),
                    group(
                        'toolbar',
                        btn(tr('拒绝', 'Decline'), () => action(false)),
                        btn(t('grant'), () => action(true), 'primary')
                    )
                );
            });
            modal(t('grant'), intro, ...rows);
        } catch (error) {
            problem(error);
        }
    }
    function check(label, initial) {
        const wrap = el('label', 'choice'),
            control = el('input');
        control.type = 'checkbox';
        control.checked = initial;
        wrap.append(control, label);
        return { control, wrap };
    }
    function settings() {
        if (!page) return;
        const original = page.policy,
            expected = page.policyVersion;
        const agentRows = el('div');
        const modeOptions = modes.map((id) => [id, t(id)]);
        function selection(p) {
            const mode = menu(modeOptions, p.mode);
            const hint = el('p', 'muted');
            const checks = kinds.slice(0, -1).map((k) => check(t(k), p.kinds?.includes(k) || false));
            const box = group('row', ...checks.map((x) => x.wrap));
            const describe = () => {
                box.hidden = mode.value !== 'custom';
                hint.textContent = {
                    off: tr('阻止所有 Agent 写入，保留现有记录。', 'Block agent writes and retain existing marks.'),
                    manual: tr('每次写入均需确认或一次性授权。', 'Every agent write needs explicit approval.'),
                    uncertain: tr(
                        '自动记录不确定、业务假设和未验证项。',
                        'Automatically record uncertainty, assumptions and unverified behavior.'
                    ),
                    core: tr('仅自动记录核心变更。', 'Only critical changes can be recorded automatically.'),
                    strict: tr(
                        '自动记录全部五类发现。用户指定项仍需授权。',
                        'Automatically record all five finding types. User-requested marks still require approval.'
                    ),
                    custom: tr('选择允许自动记录的类型。', 'Choose kinds to record automatically.'),
                }[mode.value];
            };
            mode.onchange = describe;
            describe();
            return {
                mode,
                box,
                hint,
                get: () => ({
                    mode: mode.value,
                    kinds: mode.value === 'custom' ? kinds.filter((_, i) => checks[i]?.control.checked) : undefined,
                }),
            };
        }
        const workspace = selection(original.workspace);
        const snapshot = check(
            tr(
                '保存标记行的本地源码快照（仅影响新标记和重新定位）',
                'Keep local line snapshots for new and reattached marks'
            ),
            original.snapshots
        );
        const preview = check(
            tr('向 MCP 和 CLI 详情返回当前选区的源码', 'Include the selected source in MCP and CLI details'),
            original.preview ?? true
        );
        const rules = new Map();
        function addAgent(rule) {
            const name = input(rule?.agent || '', 100),
                choice = selection(rule?.selection || { mode: 'manual' });
            const block = group(
                'rule',
                group('row', field('TODO_TREE_AGENT', name), field(t('policy'), choice.mode)),
                choice.hint,
                choice.box,
                btn(
                    tr('移除限制', 'Remove rule'),
                    () => {
                        block.remove();
                        rules.delete(block);
                    },
                    'quiet'
                )
            );
            rules.set(block, () => ({ agent: name.value.trim(), selection: choice.get() }));
            agentRows.append(block);
        }
        original.agents.forEach(addAgent);
        const add = btn(tr('＋ 添加 Agent 限制', '+ Add agent restriction'), () => {
            if (rules.size >= 30)
                throw Error(
                    tr(
                        '最多设置 30 条 Agent 限制，请先移除一条。',
                        'Remove an existing restriction before adding more than 30.'
                    )
                );
            addAgent();
        });
        const save = async () => {
            const policy = {
                workspace: workspace.get(),
                agents: Array.from(rules.values(), (fn) => fn()),
                snapshots: snapshot.control.checked,
                preview: preview.control.checked,
            };
            await api('policy', { expected, policy });
            await done(tr('策略已保存，之前的授权码已失效。', 'Policy saved. Previous approvals expired.'));
        };
        modal(
            t('policy'),
            field(tr('项目模式', 'Project mode'), workspace.mode),
            workspace.hint,
            workspace.box,
            snapshot.wrap,
            preview.wrap,
            el('hr'),
            el('h3', '', tr('按 Agent 限制', 'Per-agent restrictions')),
            el(
                'p',
                'muted',
                tr(
                    '限制只适用于启动配置中声明的 Agent，不能扩大项目权限。',
                    'Rules apply to launcher identities only and cannot expand project permissions.'
                )
            ),
            agentRows,
            add,
            actions(t('save'), save)
        );
    }
    $('closeDialog').onclick = () => $('dialog').close();
    $('dialog').onclose = () => {
        if (!$('dialog').open) $('form').replaceChildren();
    };
    $('selectPage').onchange = () => toggleRows(page.items, $('selectPage').checked);
    $('clearSelected').onclick = () => {
        selected.clear();
        selectionBar();
    };
    $('batchOpen').onclick = bulkEdit;
    $('exportOpen').onclick = () => startTransfer(t('exportFile'), () => exportMarks([...selected.values()]));
    $('importOpen').onclick = chooseFile;
    $('batchesOpen').onclick = () => startTransfer(t('batches'), batches);
    $('createOpen').onclick = create;
    $('refresh').onclick = reload;
    $('settingsOpen').onclick = settings;
    $('policyShortcut').onclick = settings;
    $('grantOpen').onclick = grant;
    $('language').onclick = () => {
        zh = !zh;
        localStorage.setItem('review-lang', zh ? 'zh' : 'en');
        language();
        reload();
    };
    for (const id of ['status', 'kind', 'agent', 'severity'])
        $(id).onchange = () => {
            offset = 0;
            reload();
        };
    for (const id of ['search', 'sessionRef', 'branch', 'owner'])
        $(id).oninput = () => {
            const ref = $('sessionRef');
            ref.setCustomValidity(
                ref.value.trim() && !/^[a-f0-9]{12}$/i.test(ref.value.trim())
                    ? tr('请输入完整的 12 位会话短码。', 'Enter a full 12-character session reference.')
                    : ''
            );
            clearTimeout(debounce);
            offset = 0;
            debounce = setTimeout(reload, 180);
        };
    $('next').onclick = () => {
        offset += limit;
        reload();
    };
    $('prev').onclick = () => {
        offset = Math.max(0, offset - limit);
        reload();
    };
    document.addEventListener('keydown', (event) => {
        if (
            $('dialog').open ||
            event.target.matches('input,select,textarea') ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey
        )
            return;
        if (event.key === '/') {
            event.preventDefault();
            $('search').focus();
        }
        if (event.key === 'Escape') document.body.classList.remove('detail-open');
    });
    language();
    load().catch((e) => {
        $('detail').replaceChildren(empty(tr('连接失败', 'Connection failed'), e.message));
    });
    setInterval(() => {
        if (!document.hidden && !$('dialog').open && page) load(true).catch(problem);
    }, 5000);
})();
