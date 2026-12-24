import pg from 'pg';

export type RunResult = { changes: number; rows: any[] };
export interface Queryable {
  run(sql: string, ...args: unknown[]): Promise<RunResult>;
  one<T = any>(sql: string, ...args: unknown[]): Promise<T | undefined>;
  all<T = any>(sql: string, ...args: unknown[]): Promise<T[]>;
}
export type TxOptions = { readOnly?: boolean };

const INT8 = 20;
const safeInt8 = (text: string) => {
  const value = Number(text);
  if (!Number.isSafeInteger(value)) throw new RangeError(`BIGINT ${text} is outside the safe JSON integer range`);
  return value;
};
// Per-pool parsers so int8 (BIGINT, COUNT) arrives as an exact number without mutating pg's global registry.
const types = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    oid === INT8 && format !== 'binary' ? safeInt8 : pg.types.getTypeParser(oid, format as any)) as pg.CustomTypesConfig['getTypeParser'],
};

export function queryable(target: pg.Pool | pg.PoolClient): Queryable {
  const exec = (sql: string, args: unknown[]) => target.query(sql, args);
  return {
    async run(sql, ...args) { const r = await exec(sql, args); return { changes: r.rowCount ?? 0, rows: r.rows }; },
    async one<T = any>(sql: string, ...args: unknown[]) { return (await exec(sql, args)).rows[0] as T | undefined; },
    async all<T = any>(sql: string, ...args: unknown[]) { return (await exec(sql, args)).rows as T[]; },
  };
}

export function createPool(connectionString: string, config: pg.PoolConfig = {}) {
  const pool = new pg.Pool({ max: 10, connectionTimeoutMillis: 5000, ...config, connectionString, types });
  // An idle client losing its connection must not crash the process; the pool replaces it.
  pool.on('error', error => console.error('PostgreSQL idle client error', error.message));
  return pool;
}

export async function transaction<T>(pool: pg.Pool, fn: (q: Queryable) => Promise<T>, options: TxOptions = {}): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query(options.readOnly ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
    const result = await fn(queryable(client));
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((rollbackError: Error) => { broken = rollbackError; });
    throw error;
  } finally {
    client.release(broken);
  }
}
