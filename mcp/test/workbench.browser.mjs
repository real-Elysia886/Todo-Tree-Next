// Run against a local Chrome or Edge installation. No external agent account or network required.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { demonstration } from '../dist/mcp/src/marks/demo.js';
import { serve } from '../dist/mcp/src/marks/http.js';
import { operator, session } from '../dist/mcp/src/marks/model.js';
import { checkInbox } from './workbench.inbox.mjs';
import { checkHandoff } from './workbench.handoff.mjs';

const output = fileURLToPath(new URL('../../output/playwright/', import.meta.url));
mkdirSync(output, { recursive: true });
const browser = await chromium.launch({
    channel: process.env.MARKS_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome'),
    headless: true,
});
try {
    for (const [lang, theme, width] of [
        ['zh', 'light', 1360],
        ['en', 'dark', 1360],
        ['zh', 'dark', 390],
        ['en', 'light', 720],
    ]) {
        const demo = await demonstration(lang);
        const { marks } = demo;
        const board = await serve(marks, 0, true);
        const chinese = lang === 'zh';
        const t = (cn, en) => (chinese ? cn : en);
        const page = await browser.newPage({
            viewport: { width, height: width < 760 ? 844 : 1050 },
            locale: t('zh-CN', 'en-US'),
            colorScheme: theme,
        });
        page.setDefaultTimeout(4500);
        const problems = [];
        page.on('pageerror', (error) => problems.push(error.message));
        page.on('response', (response) => {
            if (!response.ok()) problems.push(new URL(response.url()).pathname + ' ' + response.status());
        });
        page.on('console', (entry) => {
            if (entry.type() === 'error') problems.push(entry.text());
        });
        const file = 'src/payment.ts',
            path = join(marks.root, file),
            source = readFileSync(path);
        const q = (s) => page.locator(s);
        const click = (label) => page.getByRole('button', { name: label, exact: true }).click();
        const expectText = async (s, value) => q(s).getByText(value, { exact: false }).first().waitFor();
        const checkWidth = async () => {
            const overflow = await page.evaluate(() =>
                Array.from(
                    document.querySelectorAll(
                        'html,header,main,.board,#items,#detail,dialog[open],.source,.event,.controls,.toolbar,.picks'
                    )
                )
                    .filter((node) => node.clientWidth && node.scrollWidth > node.clientWidth + 1)
                    .map((n) => [n.tagName, n.className, n.clientWidth, n.scrollWidth])
            );
            assert.deepEqual(overflow, [], 'Do not clip controls on narrow screens.');
        };
        try {
            await page.goto(board.url);
            await q('.entry').first().waitFor();
            assert.equal(page.url(), new URL(board.url).origin + '/');
            assert.equal(await q('.entry').count(), 4);
            await checkWidth();
            if (width < 760) await q('.entry').first().click();
            await expectText('#detail', 'demo-pay-7F2A');
            await expectText('#detail', 'src/payment.ts:3:1');
            await expectText('#detail', t('已自动定位', 'Relocated'));
            await checkWidth();
            await page.screenshot({
                path: join(output, 'marks-' + t('cn', 'en') + (width < 760 ? '-narrow' : '') + '.png'),
                fullPage: true,
            });
            if (width < 760) await q('#back').click();
            await q('#search').fill('demo-review-A831');
            await page.waitForFunction(() => document.querySelectorAll('.entry').length === 3);
            await q('#search').fill('');
            await page.waitForFunction(() => document.querySelectorAll('.entry').length === 4);
            await q('#kind').selectOption('critical');
            await page.waitForFunction(() => document.querySelectorAll('.entry').length === 1);
            await q('#kind').selectOption('');
            await page.waitForFunction(() => document.querySelectorAll('.entry').length === 4);
            await q('#settingsOpen').click();
            await q('#form select').first().selectOption('custom');
            await q('#form .choice input').first().check();
            await checkWidth();
            await q('#form .primary').click();
            await expectText('#policyShortcut', t('自定义', 'Custom'));
            assert.deepEqual(marks.store.policy().workspace, { mode: 'custom', kinds: ['uncertain'] });
            const actor = session('Test fixture', {
                TODO_TREE_CONVERSATION_ID: 'not-shown-first',
                TODO_TREE_MODEL: 'first-model',
            });
            const other = session('Test fixture', {
                TODO_TREE_CONVERSATION_ID: 'not-shown-second',
                TODO_TREE_MODEL: 'second-model',
            });
            const request = {
                action: 'create',
                input: { file, line: 4, kind: 'critical', reason: 'Review failure path', verification: 'Replay test' },
            };
            const pending = await marks.request(actor, 'mcp', request, 'queue');
            assert.equal(pending.status, 'approval_required');
            const secondPending = await marks.request(other, 'mcp', request, 'queue');
            assert.notEqual(pending.sessionRef, secondPending.sessionRef);
            await q('#grantOpen').click();
            await expectText('dialog', 'Review failure path');
            const approval = q('.pending').filter({ hasText: pending.sessionRef });
            assert.match(await approval.innerText(), /first-model/);
            assert.match(await q('.pending').filter({ hasText: secondPending.sessionRef }).innerText(), /second-model/);
            assert.doesNotMatch(await q('dialog').innerText(), /not-shown/);
            await checkWidth();
            await approval.locator('.primary').click();
            await q('dialog').waitFor({ state: 'hidden' });
            assert.equal((await marks.request(other, 'mcp', request)).status, 'approval_required');
            assert.equal((await marks.request(actor, 'mcp', request)).status, 'created');
            marks.store.reject(secondPending.requestId);
            await q('#createOpen').click();
            const reason = 'Review <b>refund</b>';
            await q('#form input').first().fill(file);
            await q('#form input').last().fill('8');
            const reasonBox = q('#form textarea').first();
            for (const [bad, feedback] of [
                ['a\nsecond', t('只支持单行', 'single line')],
                ['   ', t('空格', 'Spaces')],
                ['a\ttab', t('制表符', 'tabs')],
                ['界'.repeat(801), '800'],
            ]) {
                await reasonBox.fill(bad);
                await q('#form .primary').click();
                await expectText('#formError', feedback);
                assert.equal(await reasonBox.inputValue(), bad, 'allow the reviewer to fix the original value');
                assert.ok(await reasonBox.evaluate((node) => document.activeElement === node));
            }
            await reasonBox.fill(reason);
            await q('#form textarea').last().fill('Compare totals');
            await checkWidth();
            await q('#form .primary').click();
            await expectText('#detail', reason);
            assert.equal(await q('#detail h2 b').count(), 0, 'render user text literally');
            await click(t('接纳为 TODO', 'Accept as TODO'));
            await q('dialog input').fill('release-team');
            await q('dialog .primary').click();
            await expectText('#detail', 'release-team');
            await q('#detail .toolbar')
                .first()
                .getByRole('button', { name: t('确认解决', 'Resolve'), exact: true })
                .click();
            await q('#form textarea').fill('Recorded result');
            await q('#form .primary').click();
            await expectText('#detail', 'Recorded result');
            await checkWidth();
            await click(t('删除本地记录', 'Delete local record'));
            await q('#form .primary').click();
            await q('dialog').waitFor({ state: 'hidden' });
            assert.equal(marks.list({ search: reason }).total, 0);
            const back = async () => {
                if (width < 760 && (await q('#back').isVisible())) await q('#back').click();
            };
            await back();
            const old = marks.list({ status: 'review' }).items[0];
            await q('#search').fill(old.id);
            await q('.entry[data-id="' + old.id + '"]').click();
            await expectText('#detail', old.reason);
            await click(t('重新定位', 'Reattach'));
            await q('#form input[type=number]').fill('8');
            await q('#form .primary').click();
            await q('dialog').waitFor({ state: 'hidden' });
            await expectText('#detail', t('历史验证', 'Previous evidence'));
            assert.equal(marks.get(old.id).status, 'open');
            assert.doesNotMatch(marks.handoff(old.id), /Submitted evidence/);
            await q('#detail')
                .getByRole('button', { name: t('重新定位', 'Reattach'), exact: true })
                .waitFor();
            await back();
            const insert = async (reason) =>
                marks.request(operator, 'workbench', {
                    action: 'create',
                    input: { file, line: 8, kind: 'user', reason, verification: 'Verify totals' },
                });
            const oldest = await insert('First page two');
            for (let n = 0; n < 8; n++) await insert('Later ' + n);
            const latest = await insert('Newest');
            for (const [mark, filter] of [
                [latest.mark, ''],
                [oldest.mark, 'Later'],
            ]) {
                await q('#search').fill(filter);
                await q('#refresh').click();
                await page.waitForFunction(() => document.querySelectorAll('.entry').length === 7);
                await q('#createOpen').click();
                await q('#form input').first().fill(file);
                await q('#form input').last().fill('8');
                await q('#form textarea').first().fill(mark.reason);
                await q('#form textarea').last().fill('Verify totals');
                await q('#form .primary').click();
                await expectText('#detail', mark.reason);
                assert.equal(await q('.entry[aria-pressed=true]').getAttribute('data-id'), mark.id);
                await click(t('接纳为 TODO', 'Accept as TODO'));
                await q('#form .primary').click();
                await q('dialog').waitFor({ state: 'hidden' });
                assert.equal(marks.get(mark.id).status, 'accepted');
                await expectText('#detail', t('重新打开', 'Reopen'));
                await click(t('删除本地记录', 'Delete local record'));
                await q('#form .primary').click();
                await q('dialog').waitFor({ state: 'hidden' });
                assert.throws(() => marks.get(mark.id));
                assert.equal(marks.list({ search: 'Later' }).total, 8);
                await back();
            }
            if (width > 800) {
                const agents = Array.from({ length: 30 }, (_, n) => ({
                    agent: '审'.repeat(96) + n,
                    selection: {
                        mode: 'custom',
                        kinds: ['critical', 'uncertain', 'workaround', 'unverified', 'assumption'],
                    },
                }));
                marks.store.configure({ workspace: { mode: 'strict' }, agents, snapshots: false });
                await q('#refresh').click();
                await expectText('#policyShortcut', t('严格审查', 'Strict'));
                for (const mode of ['manual', 'off']) {
                    await q('#settingsOpen').click();
                    await q('#form select').first().selectOption(mode);
                    if (mode === 'off') await q('.rule button').last().click();
                    await q('#form .primary').click();
                    await q('dialog').waitFor({ state: 'hidden' });
                    assert.equal(marks.store.policy().workspace.mode, mode);
                    assert.equal(marks.store.policy().agents.length, mode === 'off' ? 29 : 30);
                    await expectText(
                        '#policyShortcut',
                        mode === 'off' ? t('完全关闭', 'Off') : t('仅按指令', 'Manual')
                    );
                }
            }
            assert.deepEqual(readFileSync(path), source);
            assert.deepEqual(problems, []);
            console.log(
                lang,
                theme,
                width,
                'layout, validation, policy, scoped approvals, reattachment, duplicate navigation and removal passed'
            );
        } catch (e) {
            console.error('Browser errors', problems);
            throw e;
        } finally {
            await page.close();
            board.close();
            marks.close();
            demo.cleanup();
        }
    }
    for (const locale of ['en-US', 'zh-CN']) {
        await checkHandoff(browser, locale);
        await checkInbox(browser, locale);
    }
} finally {
    await browser.close();
}
