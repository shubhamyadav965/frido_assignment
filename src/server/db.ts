import "server-only";
import { Pool, type PoolClient } from "pg";

// One pool per server process. In development, Next.js reloads modules on every
// change, so the pool is parked on globalThis to avoid leaking connections.
const globalForPool = globalThis as unknown as { pgPool?: Pool };

function createPool(): Pool {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set");
  }
  return new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
}

export function getPool(): Pool {
  globalForPool.pgPool ??= createPool();
  return globalForPool.pgPool;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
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
