import { DatabaseSync } from 'node:sqlite';
import type { SqlDb, SqlValue } from './sql';

/**
 * For tests only: the app's SqlDb interface over Node's built-in SQLite, so
 * the app's real SQL runs in tests without a phone. (The app itself uses
 * expo-sqlite; this file is never imported by the app.)
 */
export function nodeSqlite(): SqlDb & { close(): void } {
  const db = new DatabaseSync(':memory:');
  return {
    async execAsync(sql) {
      db.exec(sql);
    },
    async runAsync(sql, ...params: SqlValue[]) {
      const result = db.prepare(sql).run(...params);
      return { changes: Number(result.changes) };
    },
    async getFirstAsync<T>(sql: string, ...params: SqlValue[]) {
      return (db.prepare(sql).get(...params) as T | undefined) ?? null;
    },
    async getAllAsync<T>(sql: string, ...params: SqlValue[]) {
      return db.prepare(sql).all(...params) as T[];
    },
    async withTransactionAsync(work) {
      db.exec('BEGIN');
      try {
        await work();
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close: () => db.close(),
  };
}
