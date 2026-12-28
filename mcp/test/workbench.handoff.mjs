import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { demonstration } from '../dist/mcp/src/marks/demo.js';
import { serve } from '../dist/mcp/src/marks/http.js';
import { session } from '../dist/mcp/src/marks/model.js';

// Two live HTTP services and private stores. The browser moves only the downloaded JSON between them.
export async function checkHandoff(browser, locale) {
    const narrow = locale.startsWith('zh');
    const lang = narrow ? 'zh' : 'en';
    const t = (cn, en) => (narrow ? cn : en);
    const page = await browser.newPage({
        locale,
        colorScheme: narrow ? 'dark' : 'light',
        viewport: { width: narrow ? 360 : 1360, height: 800 },
    });
    page.setDefaultTimeout(6000);
    const errors = [];
    const statuses = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('response', (response) => {
        if (!response.ok()) statuses.push([new URL(response.url()).pathname, response.status()]);
    });
    const src = await demonstration(lang);
    const a = await serve(src.marks, 0, true);
    const q = (selector) => page.locator(selector);
    const click = (selector) => q(selector).click();
    const button = (name) => page.getByRole('button', { name, exact: true }).click();
    const close = () => click('#closeDialog');
    const width = async () => {
        for (const selector of ['html', 'dialog', '.selection', '.handoff']) {
            assert.ok(await q(selector).evaluate((n) => n.scrollWidth <= n.clientWidth + 1), selector);
        }
    };
    try {
        const actor = session('Fixture', { TODO_TREE_CONVERSATION_ID: 'never-export-private' });
        const add = async (reason) => {
            const result = await src.marks.request(actor, 'mcp', {
                action: 'create',
                input: { file: 'src/payment.ts', line: 8, kind: 'critical', reason, verification: 'Replay twice' },
            });
            return result.mark;
        };
        const first = await add('Double refund never-export-private');
        for (let i = 0; i < 8; i++) await add('Other row ' + i);
        const last = await add('Recheck retries');
        await page.goto(a.url);
        await q('#items input[value="' + last.id + '"]').check();
        await click('#next');
        await q('#items input[value="' + first.id + '"]').check();
        await click('#exportOpen');
        const preview = q('.handoff pre');
        const original = JSON.parse(await preview.textContent());
        assert.equal(original.items.length, 2);
        assert.equal(original.items[0].source, original.items[1].source);
        assert.doesNotMatch(JSON.stringify(original), /never-export-private|snapshot|history|conversation|gateway/);
        const redacted = 'Check <b>twice';
        await q('.handoff textarea').first().fill(redacted);
        await q('.handoff textarea').last().fill('Inspect pending requests');
        await button(t('更新预览', 'Update preview'));
        await page.getByRole('button', { name: t('确认下载', 'Confirm download') }).waitFor();
        await click('.handoff summary');
        await width();
        const expected = await preview.textContent();
        const bundle = JSON.parse(expected);
        assert.equal(bundle.items[0].reason, redacted);
        assert.equal(bundle.items[0].source, original.items[0].source);
        assert.equal(bundle.items[1].verify, 'Inspect pending requests');
        const download = page.waitForEvent('download');
        await button(t('确认下载', 'Confirm download'));
        assert.equal(readFileSync(await (await download).path(), 'utf8'), expected);
        assert.equal(src.marks.get(last.id).reason, last.reason, 'export edits never change the original');

        await click('#exportOpen');
        await q('.handoff textarea').first().waitFor();
        src.marks.review({ id: last.id, version: last.version, action: 'note', note: 'Changed while previewing' });
        await button(t('确认下载', 'Confirm download'));
        await q('[data-action=conflict]').waitFor();
        assert.match(await q('.handoff').innerText(), new RegExp(last.id));
        await close();

        const dst = await demonstration(lang);
        const b = await serve(dst.marks, 0, true);
        try {
            await page.goto(b.url);
            await q('.entry').first().waitFor();
            const open = async (content) => {
                await click('#importOpen');
                await q('.handoff [type=file]').setInputFiles({
                    name: 'review.json',
                    mimeType: 'application/json',
                    buffer: Buffer.from(content),
                });
                await button(t('预览导入', 'Preview import'));
            };
            for (const bad of ['{', JSON.stringify({ ...bundle, version: 99 })]) {
                await open(bad);
                await q('#formError:not(:empty)').waitFor();
                await close();
                assert.equal(dst.marks.list({}).total, 4);
            }
            await open(expected);
            await q('[data-action=add]').first().waitFor();
            assert.equal(await q('[data-action=add]').count(), 2);
            assert.equal(await q('.handoff b').count(), 0);
            await width();
            await button(t('取消', 'Cancel'));
            assert.equal(dst.marks.list({}).total, 4);
            await open(expected);
            await button(t('确认导入', 'Confirm import') + ' · 2');
            await q('#dialogTitle').getByText(t('处理结果', 'Results')).waitFor();
            await close();
            assert.equal(dst.marks.list({}).total, 6);
            const kept = dst.marks.list({ search: redacted }).items[0];
            assert.equal(kept.status, 'open');
            assert.notEqual(kept.id, last.id);
            await open(expected);
            await q('[data-action=duplicate]').first().waitFor();
            assert.equal(await q('[data-action=duplicate]').count(), 2);
            assert.equal(await q('.handoff .primary').count(), 0);
            await close();
            const different = structuredClone(bundle);
            different.items[0].reason = 'Changed elsewhere';
            await open(JSON.stringify(different));
            await q('[data-action=conflict]').waitFor();
            await q('[data-action=duplicate]').waitFor();
            await close();
            assert.equal(dst.marks.get(kept.id).reason, redacted);
            await click('#batchesOpen');
            await button(t('预览撤销', 'Preview undo'));
            await q('[data-action=remove]').first().waitFor();
            assert.ok((await q('.handoff').innerText()).includes(redacted));
            dst.marks.review({ id: kept.id, version: kept.version, action: 'note', note: 'Local review' });
            await button(t('确认撤销', 'Confirm undo') + ' · 2');
            await q('#formError:not(:empty)').waitFor();
            assert.equal(dst.marks.list({}).total, 6, 'reject stale previews atomically');
            await button(t('重新预览', 'Refresh preview'));
            await q('[data-action=conflict]').waitFor();
            await width();
            await button(t('确认撤销', 'Confirm undo') + ' · 1');
            await q('#dialogTitle').getByText(t('处理结果', 'Results')).waitFor();
            assert.equal(dst.marks.list({}).total, 5);
            assert.equal(dst.marks.get(kept.id).history.at(-1).note, 'Local review');
            assert.deepEqual(statuses, [
                ['/api/import', 400],
                ['/api/undo', 400],
            ]);
            assert.deepEqual(errors, []);
            console.log(
                locale,
                'handoff download, redaction, conflict, cancellation, import, deduplication and partial undo passed'
            );
        } finally {
            b.close();
            dst.marks.close();
            dst.cleanup();
        }
    } finally {
        await page.close();
        a.close();
        src.marks.close();
        src.cleanup();
    }
}
