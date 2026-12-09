import { z } from "zod";

/**
 * Konfigurasi dari environment (.env). Server menolak start bila ada yang kurang,
 * supaya tidak pernah jalan tanpa token atau dengan token lemah.
 */
const Env = z.object({
  /** Alamat bind. Default 127.0.0.1 (hanya bisa diakses dari laptop ini). */
  HOST: z.string().default("127.0.0.1"),
  PORT: z.coerce.number().int().default(3333),
  /** Hostname yang boleh muncul di header Host/Origin (perlindungan DNS rebinding). */
  ALLOWED_HOSTS: z.string().default("localhost,127.0.0.1"),
  /**
   * Token klien, format `nama:token` dipisah koma. Nama klien dicatat di audit log.
   * Contoh: trainer-vscode:9f2c...,inspector:71ab...
   */
  MCP_TOKENS: z.string().min(1, "MCP_TOKENS wajib diisi"),
  /** Koneksi read-only (role mcp_readonly) untuk tool. */
  READONLY_DATABASE_URL: z.string().url(),
  /** Koneksi khusus audit (role mcp_audit, hanya INSERT). Kosong = audit hanya ke stdout. */
  AUDIT_DATABASE_URL: z.string().url().optional().or(z.literal("").transform(() => undefined)),
  /** Batas panggilan per klien per menit. */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(30),
});

const env = Env.parse(process.env);

const tokens = new Map<string, string>(); // token -> nama klien
for (const entry of env.MCP_TOKENS.split(",").map((s) => s.trim()).filter(Boolean)) {
  const i = entry.indexOf(":");
  const name = entry.slice(0, i).trim();
  const token = entry.slice(i + 1).trim();
  if (i < 1 || !/^[\w.-]{1,64}$/.test(name)) throw new Error(`MCP_TOKENS: nama klien tidak valid di "${entry.slice(0, 20)}..."`);
  if (token.length < 32) throw new Error(`MCP_TOKENS: token untuk "${name}" terlalu pendek (minimal 32 karakter, buat dengan: openssl rand -hex 32)`);
  tokens.set(token, name);
}

export const config = {
  ...env,
  allowedHosts: env.ALLOWED_HOSTS.split(",").map((s) => s.trim()).filter(Boolean),
  tokens,
};
