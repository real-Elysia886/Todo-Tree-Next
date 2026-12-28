import assert from 'node:assert/strict';
import { demonstration } from '../dist/mcp/src/marks/demo.js';
import { serve } from '../dist/mcp/src/marks/http.js';

export async function checkInbox(browser, locale) {
    const zh = locale.startsWith('zh');
    const page = await browser.newPage({
        locale,
        viewport: { width: zh ? 360 : 1360, height: 800 },
        colorScheme: zh ? 'dark' : 'light',
    });
    page.setDefaultTimeout(6000);
    const { marks, cleanup } = await demonstration(zh ? 'zh' : 'en');
    const server = await serve(marks, 0, true);
    const q = (s) => page.locator(s);
    const count = (n) => page.waitForFunction((n) => document.querySelectorAll('.entry').length === n, n);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    try {
        const stale = marks.list({ status: 'review' }).items[0];
        marks.review({
            id: stale.id,
            version: stale.version,
            action: 'evidence',
            check: 'replayed after edit',
            result: 'passed',
        });
        await page.goto(server.url);
        await count(4);
        for (const group of ['verify', 'confirm']) await q('[data-group=' + group + ']').waitFor();
        await q('#severity').selectOption('critical');
        await count(1);
        await q('#owner').fill('chen');
        await q('#branch').fill('missing');
        await count(0);
        await q('#branch').fill('');
        await count(1);
        const critical = marks.list({ risk: 'critical' }).items[0];
        await q('#owner').fill('');
        await q('#sessionRef').fill(critical.origin.sessionRef);
        await q('#severity').selectOption('');
        await count(marks.list({ sessionRef: critical.origin.sessionRef }).total);
        await q('#sessionRef').fill('');
        await count(4);
        await q('#selectPage').check();
        await q('#batchOpen').click();
        await q('dialog input:visible').fill('Payments');
        await q('dialog .primary').click();
        await q('[data-action=assign]').first().waitFor();
        assert.equal(marks.list({ assignee: 'Payments' }).total, 0);
        marks.review({ id: critical.id, version: critical.version, action: 'note', note: 'keep this' });
        await q('dialog .primary').click();
        await q('[data-action=conflict]').waitFor();
        assert.equal(marks.list({ assignee: 'Payments' }).total, 3);
        assert.equal(marks.get(critical.id).assignee, 'chen');
        await q('#closeDialog').click();
        await q('#selectPage').check();
        await q('#batchOpen').click();
        await q('dialog select').selectOption('defer');
        await q('dialog input:visible').fill('2032-12-31');
        await q('dialog .primary').click();
        await q('[data-action=defer]').first().waitFor();
        await q('dialog .primary').click();
        await q('#dialogTitle')
            .getByText(zh ? '处理结果' : 'Results')
            .waitFor();
        assert.equal(marks.list({}).items.filter((r) => r.deferUntil === '2032-12-31').length, 4);
        await q('#closeDialog').click();
        await q('.entry[data-id="' + critical.id + '"]').click();
        await page.getByRole('button', { name: zh ? '记录人工检查' : 'Record human check', exact: true }).click();
        await q('dialog input').fill('Replay twice');
        await q('dialog select').selectOption('passed');
        await q('dialog .primary').click();
        await q('.evidence[data-source=human]').waitFor();
        assert.equal(marks.get(critical.id).status, 'review');
        assert.ok(await q('html').evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
        assert.deepEqual(errors, []);
        console.log(locale, 'Inbox groups, filters, conflict, assignment, reminder and human evidence passed');
    } finally {
        await page.close();
        server.close();
        marks.close();
        cleanup();
    }
}
