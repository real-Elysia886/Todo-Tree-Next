import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Marks } from './service.js';
import { session, type Input } from './model.js';

export async function demonstration(lang: 'en' | 'zh' = 'zh') {
    const tr = (zh: string, en: string) => (lang === 'zh' ? zh : en);
    const base = mkdtempSync(join(tmpdir(), 'todo-tree-marks-demo-'));
    const root = join(base, 'checkout-example');
    const previous = process.env.TODO_TREE_MARK_HOME;
    process.env.TODO_TREE_MARK_HOME = join(base, 'private');
    const cleanup = () => {
        if (previous === undefined) delete process.env.TODO_TREE_MARK_HOME;
        else process.env.TODO_TREE_MARK_HOME = previous;
        if (dirname(base) === resolve(tmpdir()) && basename(base).startsWith('todo-tree-marks-demo-'))
            rmSync(base, { recursive: true, force: true, maxRetries: 3 });
    };
    let instance: Marks | undefined;
    try {
        mkdirSync(join(root, 'src'), { recursive: true });
        const file = 'src/payment.ts';
        const sample = [
            'async function checkout(order: Order) {',
            '  await gateway.charge(order);',
            '  await ledger.credit(order);',
            '  await notify(order);',
            '}',
            'async function refund(order: Order) {',
            '  await restoreCoupon(order.couponId);',
            '  return gateway.refund(order);',
            '}',
        ];
        writeFileSync(join(root, file), sample.join('\n'));
        const marks = (instance = new Marks(root));
        marks.store.configure({ workspace: { mode: 'strict' }, agents: [], snapshots: true });
        const client = (name: string, id: string) =>
            session(undefined, {
                TODO_TREE_AGENT: name,
                TODO_TREE_CONVERSATION_ID: 'demo-' + id,
                TODO_TREE_CONVERSATION_TITLE: tr('支付回调与退款复核', 'Review payment callbacks and refunds'),
            });
        const builder = client('Claude Code', 'pay-7F2A'),
            second = client('Review Bot', 'review-A831');
        const data: Input[] = [
            {
                file,
                line: 4,
                kind: 'unverified',
                symbol: 'checkout',
                reason: tr(
                    '通知失败时的重试分支还没有跑过集成测试。',
                    'The retry path after a notification failure needs an integration test.'
                ),
                verification: tr(
                    '让通知服务返回 503，确认订单状态不回滚。',
                    'Return 503 from the notification service and verify the order stays paid.'
                ),
            },
            {
                file,
                line: 3,
                kind: 'critical',
                symbol: 'checkout',
                reason: tr(
                    '订单入账移到了事务之外，写入失败可能留下不一致的状态。',
                    'Posting to the ledger outside the transaction could leave the order out of sync.'
                ),
                verification: tr(
                    '在入账完成后模拟订单更新失败，检查账单和订单状态。',
                    'Fail the order update after posting and compare the ledger with the order.'
                ),
            },
            {
                file,
                line: 7,
                kind: 'assumption',
                symbol: 'refund',
                reason: tr(
                    '当前假定退款时返还优惠券，部分退款的产品规则还未确认。',
                    'Should a partial refund restore the coupon? The code assumes it should.'
                ),
                verification: tr(
                    '分别验证全额退款、部分退款和优惠券已过期的情况。',
                    'Check full and partial refunds with active and expired coupons.'
                ),
            },
            {
                file,
                line: 2,
                kind: 'uncertain',
                symbol: 'checkout',
                reason: tr(
                    '超时重试可能重复扣款。当前调用没有传入幂等键，网关的去重行为尚未确认。',
                    'A retry after a timeout could charge twice. This call supplies no idempotency key.'
                ),
                verification: tr(
                    '模拟首次扣款成功但响应超时，使用同一个订单号重试，验证只扣款一次。',
                    'Drop the response after a successful payment. Retry the same order and confirm there is only one charge.'
                ),
            },
        ];
        for (const [i, input] of data.entries()) {
            const r = await marks.request(i % 2 ? builder : second, 'mcp', { action: 'create', input });
            if (r.status !== 'created') throw new Error('Demo fixture failed.');
            const { id, version } = r.mark;
            if (i === 0)
                await marks.request(builder, 'mcp', {
                    action: 'resolve',
                    input: {
                        id,
                        version,
                        note: tr(
                            '已模拟 503，订单状态保持已支付。等待人工确认。',
                            'Simulated a 503. Order stayed paid. Ready for review.'
                        ),
                    },
                });
            if (i === 1) marks.review({ id, version, action: 'accept', assignee: 'chen' });
            if (i === 3)
                await marks.request(second, 'mcp', {
                    action: 'update',
                    input: {
                        id,
                        version,
                        note: tr(
                            '重试用例尚未覆盖第一次请求成功、响应丢失的情况。',
                            'The retry test still needs to cover a lost response after a successful charge.'
                        ),
                        assignee: 'lin',
                    },
                });
        }
        writeFileSync(join(root, file), ['// Checkout service', ...sample].join('\n'));
        return { marks, cleanup };
    } catch (e) {
        instance?.close();
        cleanup();
        throw e;
    }
}
