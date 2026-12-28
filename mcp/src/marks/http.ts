import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { createSchema, idSchema, operator, policySchema, querySchema, requestSchema } from './model.js';
import { revision } from '../../../core/markLocation.js';
import type { Receipt } from './manifest.js';
import { batchReview, inbox } from './inbox.js';
import { batches, exportBundle, importBundle, undoBatch } from './handoff.js';
import type { Marks } from './service.js';

const assets: Record<string, [string, string]> = {
    '/': ['index.html', 'text/html'],
    '/app.js': ['app.js', 'text/javascript'],
    '/app.css': ['app.css', 'text/css'],
};
const buildRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const workbench = resolve(buildRoot, basename(dirname(buildRoot)) === 'dist' ? '../../workbench' : 'workbench');

async function parseBody(req: IncomingMessage) {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (
            size >
            (['/api/export', '/api/import', '/api/batch'].includes(req.url ?? '')
                ? 4194304
                : req.url === '/api/policy'
                  ? 65536
                  : 16384)
        )
            throw new Error('Request is too large.');
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function dispatch(marks: Marks, path: string, input: unknown, demo: boolean, receipt?: Receipt) {
    switch (path) {
        case '/api/batch':
            return batchReview(marks.store, input);
        case '/api/export':
            return exportBundle(marks.store, input);
        case '/api/import':
            return importBundle(marks.store, input);
        case '/api/undo':
            return undoBatch(marks.store, input);
        case '/api/batches':
            return batches(marks.store);
        case '/api/list': {
            const query = querySchema.parse(input);
            const page = marks.store.list(query, true);
            return {
                workspace: basename(marks.root),
                ci: receipt && { ...receipt, current: receipt.head === revision(marks.root).commit },
                demo,
                policyVersion: marks.store.policyVersion(),
                policy: marks.store.policy(),
                pending: marks.store.pending(),
                ...page,
                items: inbox(marks.root, page.items),
            };
        }
        case '/api/detail': {
            const { id } = z.object({ id: idSchema }).strict().parse(input);
            const { m, ...detail } = marks.detail(id);
            return { ...m, ...detail };
        }
        case '/api/create':
            return marks.request(operator, 'workbench', {
                action: 'create',
                input: createSchema.extend({ kind: z.literal('user') }).parse(input),
            });
        case '/api/review':
            return marks.review(input as Parameters<Marks['review']>[0]);
        case '/api/forget': {
            const { id, version } = z
                .object({ id: idSchema, version: z.number().int().positive() })
                .strict()
                .parse(input);
            return marks.store.forget(id, version);
        }
        case '/api/policy': {
            const { policy, expected } = z
                .object({ policy: policySchema, expected: z.union([z.number().int().nonnegative(), policySchema]) })
                .strict()
                .parse(input);
            return marks.store.configure(policy, expected);
        }
        case '/api/approve':
            return marks.store.approve(z.object({ requestId: requestSchema }).strict().parse(input).requestId);
        case '/api/reject':
            return marks.store.reject(z.object({ requestId: requestSchema }).strict().parse(input).requestId);
        default:
            throw new Error('Unknown operation.');
    }
}

export async function serve(marks: Marks, port = 0, demo = false, receipt?: Receipt) {
    const key = randomBytes(32).toString('hex');
    let host = '';
    const server = createServer(
        { maxHeaderSize: 8192, requestTimeout: 10000, headersTimeout: 10000 },
        async (req, res) => {
            const path = req.url || '';
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Referrer-Policy', 'no-referrer');
            res.setHeader(
                'Content-Security-Policy',
                "default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
            );
            const deny = () => {
                res.writeHead(403);
                res.end('This workbench requires its private local URL.');
            };
            if (!host || req.headers.host !== host) return deny();
            if (req.method === 'GET' && Object.hasOwn(assets, path)) {
                const [name, type] = assets[path];
                try {
                    const body = readFileSync(resolve(workbench, name));
                    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' });
                    res.end(body);
                } catch {
                    res.writeHead(500);
                    res.end('Missing workbench assets.');
                }
                return;
            }
            if (
                req.method !== 'POST' ||
                req.headers.origin !== 'http://' + host ||
                req.headers['x-todo-session'] !== key ||
                req.headers['content-type'] !== 'application/json'
            )
                return deny();
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            try {
                res.end(JSON.stringify(await dispatch(marks, path, await parseBody(req), demo, receipt)));
            } catch (e) {
                const message =
                    e instanceof z.ZodError
                        ? 'Invalid fields: ' + e.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ')
                        : e instanceof Error
                          ? e.message
                          : 'Request failed.';
                res.writeHead(400);
                res.end(JSON.stringify({ error: message }));
            }
        }
    );
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No workbench address.');
    host = '127.0.0.1:' + address.port;
    return {
        url: 'http://' + host + '/#' + key,
        close: () => {
            server.close();
            server.closeAllConnections();
        },
    };
}
