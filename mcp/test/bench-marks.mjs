// Start one fresh process for each size so the high-water mark is independent.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, realpathSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir, cpus } from 'node:os';
import { chromium } from 'playwright-core';
import { Marks, fingerprint } from '../dist/mcp/src/marks/service.js';
import { serve } from '../dist/mcp/src/marks/http.js';
import { session } from '../dist/mcp/src/marks/model.js';
import { locateMany } from '../dist/mcp/src/marks/tracking.js';
import { capture } from '../dist/core/markLocation.js';

const sizes = [100, 1000, 10000];
const size = Number(process.argv[2]);
if (!size) {
    for (const count of sizes)
        execFileSync(process.execPath, [fileURLToPath(import.meta.url), String(count)], {
            stdio: 'inherit',
            windowsHide: true,
        });
} else {
    assert(sizes.includes(size));
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'inbox-performance-')));
    const root = join(base, 'project');
    mkdirSync(root);
    process.env.TODO_TREE_MARK_HOME = join(base, 'store');
    const m = new Marks(root);
    const actors = Array.from({ length: 10 }, (_, i) => session('client-' + i, {}));
    const rows = [];
    const metrics = { first: [], filter: [], locate: [] };
    const stats = (arr) => {
        const [cold, ...warm] = arr;
        warm.sort((a, b) => a - b);
        const rounded = (x) => Math.round(x * 10) / 10;
        const p = (q) => rounded(warm[Math.ceil(warm.length * q) - 1]);
        return { cold: rounded(cold), n: warm.length, p50: p(0.5), p95: p(0.95) };
    };
    let server, browser;
    try {
        for (let n = 0; n < size / 100; n++) {
            const file = 'module-' + n + '.ts';
            const path = join(root, file);
            const body = Array.from({ length: 100 }, (_, i) => 'refund(' + n + ', ' + i + ');').join('\n');
            writeFileSync(path, body);
            for (let i = 0; i < 100; i++) {
                const anchor = capture(root, { file, line: i + 1 }).anchor;
                const at = new Date(1700000000000 + rows.length).toISOString();
                const origin = actors[i % 10];
                rows.push({
                    id: randomUUID(),
                    kind: i % 5 === 0 ? 'critical' : 'uncertain',
                    version: 1,
                    status: 'open',
                    origin,
                    anchor,
                    git: {},
                    created: at,
                    updated: at,
                    round: 1,
                    reason: 'Verify refund ' + n + ' / ' + i,
                    verification: 'Replay timeout',
                    history: [
                        {
                            at,
                            actor: origin,
                            action: 'create',
                            via: 'automatic',
                            tool: 'mcp:create_mark',
                            sourceHash: anchor.fileHash,
                            round: 1,
                        },
                    ],
                });
            }
            writeFileSync(path, '// moved down\n' + body);
        }
        m.store.write(() => {
            for (const row of rows) m.store.put(row, fingerprint(row.kind, row.reason, row.anchor));
        });
        server = await serve(m);
        browser = await chromium.launch({
            channel: process.env.MARKS_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome'),
            headless: true,
        });
        const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, locale: 'en-US' });
        const painted = () =>
            page.evaluate(
                () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))
            );
        for (let i = 0; i < 21; i++) {
            const start = performance.now();
            if (i === 0) await page.goto(server.url);
            else await page.reload();
            await page.locator('#detail h2').waitFor();
            await painted();
            assert.equal(await page.locator('#severity').inputValue(), '');
            assert.equal(await page.locator('#range').textContent(), '1–7 / ' + size);
            metrics.first.push(performance.now() - start);
            const filter = performance.now();
            await page.locator('#severity').selectOption('critical');
            await page.waitForFunction(
                (expected) =>
                    document.querySelector('#range').textContent.endsWith('/ ' + expected) &&
                    document.querySelector('#detail [data-kind=critical]'),
                size / 5
            );
            await painted();
            metrics.filter.push(performance.now() - filter);
            const locate = performance.now();
            const result = locateMany(root, rows);
            metrics.locate.push(performance.now() - locate);
            for (const r of rows) assert.equal(result.get(r.id).range.line, r.anchor.line + 1);
        }
        console.log(
            JSON.stringify({
                size,
                node: process.version,
                browser: browser.version(),
                cpu: cpus()[0].model,
                platform: process.platform,
                ms: Object.fromEntries(Object.entries(metrics).map(([k, v]) => [k, stats(v)])),
                nodeMaxRssMiB: Math.round((process.resourceUsage().maxRSS / 1024) * 10) / 10,
                wrongPositions: 0,
                checkedPerPass: rows.length,
            })
        );
    } finally {
        await browser?.close();
        server?.close();
        m.close();
        rmSync(base, { recursive: true, force: true, maxRetries: 5 });
    }
}
