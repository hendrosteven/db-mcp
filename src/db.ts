import pg from "pg";
import { config } from "./config.ts";

// Kolom DATE/TIMESTAMP dikembalikan sebagai teks apa adanya (tanpa konversi zona waktu).
pg.types.setTypeParser(1082, (v) => v); // date
pg.types.setTypeParser(1114, (v) => v.slice(0, 16)); // timestamp -> "YYYY-MM-DD HH:MM"

/** Pool read-only: role mcp_readonly, hanya boleh SELECT pada 3 view di schema core. */
const readonlyPool = new pg.Pool({
  connectionString: config.READONLY_DATABASE_URL,
  max: 5,
  statement_timeout: 5000,
  application_name: "db-mcp",
});

/**
 * Menjalankan SATU query terparameter di dalam transaksi READ ONLY.
 * Lapis keamanan: (1) query tetap, nilai dikirim sebagai $1/$2, (2) transaksi READ ONLY,
 * (3) role database yang memang hanya punya hak SELECT pada view.
 */
export async function readOnlyQuery(text: string, values: unknown[]) {
  const client = await readonlyPool.connect();
  try {
    await client.query("BEGIN TRANSACTION READ ONLY");
    const res = await client.query(text, values);
    await client.query("COMMIT");
    return res.rows as Record<string, unknown>[];
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Pool audit: role mcp_audit, hanya boleh INSERT ke audit.mcp_access. */
export const auditPool = config.AUDIT_DATABASE_URL
  ? new pg.Pool({ connectionString: config.AUDIT_DATABASE_URL, max: 2, application_name: "db-mcp-audit" })
  : null;

export async function closePools() {
  await Promise.allSettled([readonlyPool.end(), auditPool?.end()]);
}
