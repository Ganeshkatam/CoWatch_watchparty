import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool, type PoolClient, type PoolConfig, type QueryResult } from "pg";
import config from "../config.ts";

export type PostgresClient = Pool | PoolClient;

export interface ExtendedPoolConfig extends PoolConfig {
  prepareThreshold?: number;
}

export let postgres: Pool | undefined = undefined;
if (config.DATABASE_URL) {
  postgres = createPool(config.DATABASE_URL);
}

export function setPostgresForTesting(pool: Pool | { query: (...args: any[]) => Promise<any> } | null | undefined): void {
  postgres = (pool as Pool) || undefined;
}

function resolveSslCaCert(): string | undefined {
  const candidates = [
    process.env.PGSSLROOTCERT,
    fileURLToPath(new URL("../prod-ca-2021.crt", import.meta.url)),
    fileURLToPath(new URL("../../prod-ca-2021.crt", import.meta.url)),
    path.resolve(process.cwd(), "prod-ca-2021.crt"),
    path.resolve(process.cwd(), "server/prod-ca-2021.crt"),
  ].filter((p): p is string => Boolean(p && p.trim()));

  for (const certPath of candidates) {
    if (fs.existsSync(certPath)) {
      return fs.readFileSync(certPath, "utf8");
    }
  }
  return undefined;
}

function createPool(connectionString: string): Pool {
  const isSslDisabled = connectionString.includes("sslmode=disable");
  const caCert = resolveSslCaCert();

  const poolConfig: ExtendedPoolConfig = {
    connectionString,
    ssl: isSslDisabled
      ? false
      : {
        rejectUnauthorized: true,
        ...(caCert ? { ca: caCert } : {}),
      },
    options: "-c default_transaction_isolation=read\\ committed",
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    prepareThreshold: 0,
  };
  const pool = new Pool(poolConfig);

  // Handle errors on idle clients in the pool to prevent unhandled ECONNRESET crashes
  pool.on("error", (err) => {
    console.error("PostgreSQL pool idle client error:", err.message);
  });

  return pool;
}

/**
 * Use this if we need a new connection pool instead of sharing.
 * Guarantees we'll return a pool because we throw if we don't have it configured
 * @returns
 */
export function newPostgres(): Pool {
  if (!config.DATABASE_URL) {
    throw new Error("postgres not configured");
  }
  return postgres || createPool(config.DATABASE_URL);
}

export async function updateObject(
  postgres: PostgresClient,
  table: string,
  object: AnyDict,
  condition: AnyDict,
): Promise<QueryResult<Record<string, unknown>>> {
  const columns = Object.keys(object);
  const values = Object.values(object);
  // TODO support compound conditions, not just one
  let query = `UPDATE ${table} SET ${columns
    .map((c, i) => `"${c}" = $${i + 1}`)
    .join(",")}
    WHERE "${Object.keys(condition)[0]}" = $${Object.keys(object).length + 1}
    RETURNING *`;
  //console.log(query);
  const result = await postgres.query(query, [
    ...values,
    condition[Object.keys(condition)[0]],
  ]);
  return result;
}

export async function insertObject(
  postgres: PostgresClient,
  table: string,
  object: AnyDict,
): Promise<QueryResult<Record<string, unknown>>> {
  const columns = Object.keys(object);
  const values = Object.values(object);
  let query = `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(",")})
    VALUES (${values.map((_, i) => "$" + (i + 1)).join(",")})
    RETURNING *`;
  // console.log(query);
  const result = await postgres.query(query, values);
  return result;
}

export async function upsertObject(
  postgres: PostgresClient,
  table: string,
  object: AnyDict,
  conflict: BooleanDict,
): Promise<QueryResult<Record<string, unknown>>> {
  const columns = Object.keys(object);
  const values = Object.values(object);
  let query = `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(",")})
    VALUES (${values.map((_, i) => "$" + (i + 1)).join(",")})
    ON CONFLICT (${Object.keys(conflict)
      .map((k) => `"${k}"`)
      .join(",")})
    DO UPDATE SET ${Object.keys(object)
      .map((c) => `"${c}" = EXCLUDED."${c}"`)
      .join(",")}
    RETURNING *`;
  // console.log(query);
  const result = await postgres.query(query, values);
  return result;
}

