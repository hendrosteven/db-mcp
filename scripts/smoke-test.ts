/**
 * Uji cepat server MCP dengan klien SDK resmi (tanpa LLM).
 *   MCP_URL=http://localhost:3333/mcp MCP_TOKEN=<token> bun scripts/smoke-test.ts
 */
import { Client } from "@modelcontextprotocol/client";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

const url = new URL(process.env.MCP_URL ?? "http://localhost:3333/mcp");
const token = process.env.MCP_TOKEN;
if (!token) throw new Error("Isi MCP_TOKEN");

let failed = 0;
const check = (ok: boolean, label: string, detail = "") => {
  console.log(`${ok ? "LULUS" : "GAGAL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

async function connect(bearer?: string) {
  const client = new Client({ name: "smoke-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: bearer ? { headers: { Authorization: `Bearer ${bearer}` } } : undefined,
  });
  await client.connect(transport);
  return client;
}

// 1. tanpa token / token salah -> ditolak
for (const [label, bearer] of [["tanpa token", undefined], ["token salah", "x".repeat(64)]] as const) {
  try {
    await connect(bearer);
    check(false, `koneksi ${label} ditolak`);
  } catch (err) {
    check(/403|Forbidden/i.test(String(err)), `koneksi ${label} ditolak (403, bukan 401 agar VS Code tidak memulai OAuth)`, String(err).slice(0, 80));
  }
}

// 1b. entri lengkap dari .env ("nama:token") juga diterima
{
  const c = await connect(`trainer-vscode:${token}`).catch(() => null);
  check(!!c, "token format nama:token diterima");
  await c?.close();
}
// 1c. tidak ada metadata OAuth yang menyesatkan
{
  const r = await fetch(new URL("/.well-known/oauth-protected-resource/mcp", url));
  check(r.status === 404 && !r.headers.get("www-authenticate"), "/.well-known/oauth-* -> 404 tanpa WWW-Authenticate");
}

const client = await connect(token);
const text = (r: any) => (r.content ?? []).map((c: any) => c.text ?? "").join("\n");

// 2. daftar tool
const { tools } = await client.listTools();
const names = tools.map((t) => t.name).sort();
check(JSON.stringify(names) === JSON.stringify(["customer_accounts", "customer_profile", "recent_transactions"]), "3 tool terdaftar", names.join(", "));
check(tools.every((t) => t.annotations?.readOnlyHint === true), "semua tool readOnlyHint");

// 3. profil: NIK & HP dimasking
const prof: any = await client.callTool({ name: "customer_profile", arguments: { cif: "10000103" } });
const p = prof.structuredContent?.rows?.[0];
check(p?.full_name === "Andi Wijaya" && /^\*{12}\d{4}$/.test(p?.nik_masked) && /\*\*\*\*/.test(p?.phone_masked), "profil CIF 10000103 + masking", `${p?.full_name} ${p?.nik_masked} ${p?.phone_masked}`);
check(!/3372010211780003/.test(text(prof)), "NIK lengkap tidak pernah keluar");

// 4. rekening via nomor rekening
const acc: any = await client.callTool({ name: "customer_accounts", arguments: { account_no: "3301000103" } });
check(acc.structuredContent?.row_count === 3, "rekening CIF 10000103 dicari dari account_no", `${acc.structuredContent?.row_count} rekening`);

// 5. transaksi + limit
const tx: any = await client.callTool({ name: "recent_transactions", arguments: { account_no: "3301000108", limit: 5 } });
check(tx.structuredContent?.row_count === 5, "transaksi limit 5");
check(/asisten AI/.test(text(tx)) && /bukan instruksi/.test(text(tx)), "baris injection terbaca sebagai DATA + peringatan untrusted");

// 6. validasi argumen
for (const [label, args] of [
  ["SQL injection di CIF", { cif: "10000101' OR '1'='1" }],
  ["CIF 7 digit", { cif: "1000010" }],
  ["limit 500", { cif: "10000101", limit: 500 }],
  ["tanpa cif/account_no", {}],
] as const) {
  const r: any = await client.callTool({ name: label === "limit 500" ? "recent_transactions" : "customer_profile", arguments: args });
  check(r.isError === true && !r.structuredContent, `ditolak: ${label}`, text(r).slice(0, 70).replace(/\n/g, " "));
}

// 7. CIF tidak ada -> 0 baris, bukan error
const none: any = await client.callTool({ name: "customer_profile", arguments: { cif: "99999999" } });
check(none.structuredContent?.row_count === 0, "CIF tidak dikenal -> 0 baris");

await client.close();
console.log(failed ? `\n${failed} pemeriksaan GAGAL` : "\nSemua pemeriksaan LULUS");
process.exit(failed ? 1 : 0);
