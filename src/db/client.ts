import { Pool, PoolClient, QueryResult, QueryResultRow } from "pg";
import { config } from "../config.js";
import { logger } from "../utils/logger.js";

let pool: Pool | null = null;

export function createPool(): Pool {
  pool = new Pool({
    host:             config.db.host,
    port:             config.db.port,
    database:         config.db.database,
    user:             config.db.user,
    password:         config.db.password,
    max:              config.db.maxConnections,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 5000,
    ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
  });

  pool.on("error", (err) => {
    logger.error({ err }, "Idle DB client error");
  });

  return pool;
}

export function getPool(): Pool {
  if (!pool) throw new Error("DB pool not initialised");
  return pool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  sql: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  return getPool().query<T>(sql, params);
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDbHealth(): Promise<boolean> {
  try { await query("SELECT 1"); return true; } catch { return false; }
}

export async function closePool(): Promise<void> {
  if (pool) { await pool.end(); pool = null; }
}
