import { auditPool } from "./db.ts";

export type AuditEntry = {
  client: string;
  tool: string;
  args: unknown;
  outcome: "ok" | "invalid" | "error";
  rowCount?: number;
  latencyMs?: number;
  remoteAddr?: string;
  userAgent?: string;
  error?: string;
};

/**
 * Audit di sisi SERVER: dicatat apa pun klien/modelnya (Copilot, Inspector, aplikasi lain).
 * Selalu ke stdout (JSON per baris, terlihat di `docker compose logs mcp`),
 * dan ke tabel audit.mcp_access bila AUDIT_DATABASE_URL diisi.
 * Yang dicatat: siapa (nama token), tool, argumen, hasil, jumlah baris. ISI data nasabah TIDAK dicatat.
 */
export async function audit(e: AuditEntry) {
  console.log(JSON.stringify({ type: "audit", at: new Date().toISOString(), ...e }));
  if (!auditPool) return;
  try {
    await auditPool.query(
      `INSERT INTO audit.mcp_access (client, tool, args, outcome, row_count, latency_ms, remote_addr, user_agent, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [e.client, e.tool, JSON.stringify(e.args ?? {}), e.outcome, e.rowCount ?? null, e.latencyMs ?? null,
       e.remoteAddr ?? null, e.userAgent?.slice(0, 256) ?? null, e.error ?? null],
    );
  } catch (err) {
    console.error(JSON.stringify({ type: "audit_write_failed", error: String(err) }));
  }
}
