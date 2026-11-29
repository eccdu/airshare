import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function createMockKv(): KVNamespace {
  const map = new Map<string, string>();
  return {
    async get(key: string, type?: string) {
      const val = map.get(key) ?? null;
      if (val === null) return null;
      if (type === "json") return JSON.parse(val);
      return val;
    },
    async put(key: string, value: string) {
      map.set(key, value);
    },
    async delete(key: string) {
      map.delete(key);
    },
    async list(opts?: { prefix?: string; cursor?: string }) {
      const prefix = opts?.prefix ?? "";
      const keys = [...map.keys()]
        .filter((k) => k.startsWith(prefix))
        .map((name) => ({ name }));
      return { keys, list_complete: true, cacheStatus: null };
    },
  } as unknown as KVNamespace;
}

export function createMockD1(): { db: D1Database; raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  for (const filename of ["0001_init.sql", "0002_video_renditions.sql"]) {
    const migrationSql = readFileSync(
      resolve(__dirname, `../../migrations/${filename}`),
      "utf8"
    );
    raw.exec(migrationSql);
  }

  const makeStatement = (sql: string, bound: unknown[] = []): D1PreparedStatement =>
    ({
      bind(...params: unknown[]) {
        return makeStatement(sql, params.map((p) => (p === undefined ? null : p)));
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const stmt = raw.prepare(sql);
        const row = stmt.get(...(bound as (string | number | Uint8Array | null)[])) as
          | Record<string, unknown>
          | undefined;
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as T;
      },
      async run() {
        const stmt = raw.prepare(sql);
        const info = stmt.run(...(bound as (string | number | Uint8Array | null)[]));
        return {
          success: true,
          meta: {
            duration: 0,
            changes: Number(info.changes ?? 0),
            last_row_id: Number(info.lastInsertRowid ?? 0),
            changed_db: true,
            size_after: 0,
            rows_read: 0,
            rows_written: Number(info.changes ?? 0),
          },
        } as D1Result;
      },
      async all<T = Record<string, unknown>>() {
        const stmt = raw.prepare(sql);
        const rows = stmt.all(...(bound as (string | number | Uint8Array | null)[])) as T[];
        return {
          success: true,
          results: rows,
          meta: {
            duration: 0,
            changes: 0,
            last_row_id: 0,
            changed_db: false,
            size_after: 0,
            rows_read: rows.length,
            rows_written: 0,
          },
        } as D1Result<T>;
      },
      async raw<T = unknown[]>() {
        const stmt = raw.prepare(sql);
        const rows = stmt.all(...(bound as (string | number | Uint8Array | null)[])) as Record<
          string,
          unknown
        >[];
        return rows.map((r) => Object.values(r)) as T[];
      },
    }) as unknown as D1PreparedStatement;

  const db = {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]) {
      const results: D1Result<T>[] = [];
      for (const s of statements) {
        results.push((await s.run()) as D1Result<T>);
      }
      return results;
    },
    async exec(sql: string) {
      raw.exec(sql);
      return { count: 1, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;

  return { db, raw };
}

export function createMockCache(): Cache {
  const store = new Map<string, Response>();
  return {
    async match(req: RequestInfo | URL) {
      const key = typeof req === "string" ? req : req instanceof URL ? req.toString() : req.url;
      const hit = store.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req: RequestInfo | URL, res: Response) {
      const key = typeof req === "string" ? req : req instanceof URL ? req.toString() : req.url;
      store.set(key, res.clone());
    },
    async delete(req: RequestInfo | URL) {
      const key = typeof req === "string" ? req : req instanceof URL ? req.toString() : req.url;
      return store.delete(key);
    },
  } as unknown as Cache;
}
