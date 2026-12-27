import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { connect, dataFile } from '../../../core/markReader.js';
import { workspaceRoot } from '../../../core/markLocation.js';
import { defaultPolicy, policySchema, requestSchema, type Mark, type Policy, type Query } from './model.js';

export type Pending = { requestId: string; message: string; expires: number };
const approvalWindow = 5 * 60 * 1000;

export class Store {
    readonly root: string;
    private readonly db: ReturnType<typeof connect>;

    constructor(dir: string) {
        this.root = workspaceRoot(dir);
        const file = dataFile(this.root);
        mkdirSync(dirname(file), { mode: 0o700, recursive: true });
        this.db = connect(file, false);
        try {
            if (process.platform !== 'win32') chmodSync(file, 0o600);
            this.db.exec('PRAGMA secure_delete=ON;');
            this.write(() => {
                const version = this.db.prepare('PRAGMA user_version').get()?.user_version;
                if (version === 0) {
                    this.db.exec(
                        'CREATE TABLE config (id INTEGER PRIMARY KEY, data TEXT NOT NULL);' +
                            'CREATE TABLE grants (id TEXT PRIMARY KEY, expires INTEGER NOT NULL);' +
                            'CREATE TABLE marks (id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL UNIQUE, status TEXT NOT NULL, updated TEXT NOT NULL, data TEXT NOT NULL);' +
                            'CREATE INDEX recency ON marks(updated DESC,id);'
                    );
                } else if (version !== 1 && version !== 2) throw new Error('Unsupported agent mark database version.');
                if (version !== 2)
                    this.db.exec(
                        'DELETE FROM grants;CREATE TABLE pending (id TEXT PRIMARY KEY, message TEXT NOT NULL, expires INTEGER NOT NULL); PRAGMA user_version=2;'
                    );
                this.prune();
            });
        } catch (err) {
            this.close();
            throw err;
        }
    }

    close() {
        this.db.close();
    }

    // No async waits inside a transaction, including MCP confirmation dialogs.
    write<T>(run: () => T): T {
        this.db.exec('BEGIN IMMEDIATE');
        try {
            const result = run();
            if (result instanceof Promise) throw new Error('Transaction must be synchronous');
            this.db.exec('COMMIT');
            return result;
        } catch (e) {
            this.db.exec('ROLLBACK');
            throw e;
        }
    }

    policy(): Policy {
        const row = this.db.prepare('SELECT data FROM config WHERE id=1').get();
        return row ? policySchema.parse(JSON.parse(String(row.data))) : defaultPolicy();
    }

    configure(input: Policy, expected?: Policy) {
        const p = policySchema.parse(input);
        this.write(() => {
            if (expected && JSON.stringify(this.policy()) !== JSON.stringify(policySchema.parse(expected)))
                throw new Error('Policy changed; reload and retry.');
            this.db.prepare('INSERT OR REPLACE INTO config VALUES (1,?)').run(JSON.stringify(p));
            this.db.exec('DELETE FROM grants;DELETE FROM pending');
        });
        return p;
    }

    private prune() {
        const now = Date.now();
        this.db.prepare('DELETE FROM pending WHERE expires<=?').run(now);
        this.db.prepare('DELETE FROM grants WHERE expires<=?').run(now);
    }

    // Only explicit requests enter the review queue. No conversation IDs or code previews.
    enqueue(id: string, message: string) {
        this.prune();
        const expires = Date.now() + approvalWindow;
        this.db.prepare('INSERT OR REPLACE INTO pending VALUES(?,?,?)').run(id, message, expires);
        this.db.exec(
            'DELETE FROM pending WHERE id IN (SELECT id FROM pending ORDER BY expires DESC, rowid DESC LIMIT -1 OFFSET 30)'
        );
        return expires;
    }

    pending(): Pending[] {
        if (this.db.prepare('SELECT 1 FROM pending WHERE expires<=? LIMIT 1').get(Date.now()))
            this.write(() => this.prune());
        return this.db
            .prepare('SELECT id AS requestId,message,expires FROM pending WHERE expires>? ORDER BY expires DESC')
            .all(Date.now()) as Pending[];
    }

    reject(id: string) {
        requestSchema.parse(id);
        this.write(() => this.db.prepare('DELETE FROM pending WHERE id=?').run(id));
        return { requestId: id };
    }

    approve(id: string) {
        requestSchema.parse(id);
        const expires = Date.now() + approvalWindow;
        this.write(() => {
            if (this.policy().workspace.mode === 'off') throw new Error('Agent marks are disabled.');
            this.prune();
            if (this.db.prepare('DELETE FROM pending WHERE id=?').run(id).changes !== 1)
                throw new Error('Unknown or expired approval request. Ask the agent to request approval again.');
            this.db.prepare('INSERT OR REPLACE INTO grants VALUES(?,?)').run(id, expires);
        });
        return { requestId: id, expires: new Date(expires).toISOString() };
    }

    consume(id: string) {
        return this.db.prepare('DELETE FROM grants WHERE id=? AND expires>?').run(id, Date.now()).changes === 1;
    }

    clearRequest(id: string) {
        this.db.prepare('DELETE FROM pending WHERE id=?').run(id);
        this.db.prepare('DELETE FROM grants WHERE id=?').run(id);
    }

    get(id: string): Mark {
        const row = this.db.prepare('SELECT data FROM marks WHERE id=?').get(id);
        if (!row) throw new Error('Unknown mark for this workspace.');
        return JSON.parse(String(row.data));
    }

    forget(id: string, version: number) {
        this.write(() => {
            const m = this.get(id);
            if (m.version !== version) throw new Error('Stale mark version. Refresh before removing.');
            this.db.prepare('DELETE FROM marks WHERE id=?').run(id);
            this.db.prepare('DELETE FROM pending WHERE instr(message,?)>0').run(id);
        });
        return { removed: id };
    }

    duplicate(key: string) {
        const row = this.db.prepare('SELECT data FROM marks WHERE fingerprint=?').get(key);
        return row ? (JSON.parse(String(row.data)) as Mark) : undefined;
    }

    put(m: Mark, fingerprint?: string) {
        const json = JSON.stringify(m);
        if (fingerprint) {
            this.db
                .prepare(
                    'INSERT INTO marks VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET fingerprint=excluded.fingerprint,status=excluded.status,updated=excluded.updated,data=excluded.data'
                )
                .run(m.id, fingerprint, m.status, m.updated, json);
        } else {
            this.db
                .prepare('UPDATE marks SET status=?,updated=?,data=? WHERE id=?')
                .run(m.status, m.updated, json, m.id);
        }
        return m;
    }

    list(q: Query = {}, privateSearch = false) {
        const predicates: string[] = [];
        const args: string[] = [];
        const match = (field: string, value?: string) => {
            if (value) {
                predicates.push(field + '=?');
                args.push(value);
            }
        };
        match('status', q.status);
        match("json_extract(data,'$.kind')", q.kind);
        match("json_extract(data,'$.origin.agent')", q.agent);
        if (q.search) {
            const keys = ['id', 'reason', 'verification', 'anchor.file', 'origin.agent', 'assignee', 'symbol'];
            if (privateSearch) keys.push('origin.conversation.id', 'origin.conversation.title');
            const details = ['note', 'actor.agent', 'assignee'];
            if (privateSearch) details.push('actor.conversation.id', 'actor.conversation.title');
            const matches = (source: string, fields: string[]) =>
                fields.map((k) => 'instr(lower(json_extract(' + source + ",'$." + k + "')),lower(?))>0").join(' OR ');
            predicates.push(
                '(' +
                    matches('data', keys) +
                    " OR EXISTS (SELECT 1 FROM json_each(marks.data,'$.history') e WHERE " +
                    matches('e.value', details) +
                    '))'
            );
            args.push(...[...keys, ...details].map(() => q.search!));
        }
        const where = predicates.length ? ' WHERE ' + predicates.join(' AND ') : '';
        const offset = q.offset ?? 0,
            limit = q.limit ?? 50;
        const grouped = this.db
            .prepare(
                "SELECT status, json_extract(data,'$.kind') AS kind, json_extract(data,'$.origin.agent') AS agent, count(*) AS n FROM marks" +
                    where +
                    ' GROUP BY status,kind,agent'
            )
            .all(...args);
        const summary = {
            status: Object.create(null) as Record<string, number>,
            kind: Object.create(null) as Record<string, number>,
            agent: Object.create(null) as Record<string, number>,
        };
        let total = 0;
        for (const row of grouped) {
            const n = Number(row.n);
            total += n;
            for (const col of ['status', 'kind', 'agent'] as const) {
                const key = String(row[col]);
                summary[col][key] = (summary[col][key] ?? 0) + n;
            }
        }
        const rows = this.db
            .prepare('SELECT data FROM marks' + where + ' ORDER BY updated DESC,id LIMIT ? OFFSET ?')
            .all(...args, limit, offset);
        return { total, summary, offset, limit, items: rows.map((row) => JSON.parse(String(row.data)) as Mark) };
    }
}
