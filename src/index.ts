import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { createMcpExpressApp } from "@modelcontextprotocol/express";
import { NodeStreamableHTTPServerTransport } from "@modelcontextprotocol/node";
import { config } from "./config.ts";
import { closePools } from "./db.ts";
import { buildServer, type Caller } from "./server.ts";

// createMcpExpressApp memvalidasi header Host/Origin (perlindungan DNS rebinding) dan membatasi body JSON.
const app = createMcpExpressApp({ host: config.HOST, allowedHosts: config.allowedHosts, jsonLimit: "64kb" });
app.disable("x-powered-by");

// ------------------------------------------------------------------ autentikasi bearer token
const sha = (s: string) => createHash("sha256").update(s).digest();
const known = [...config.tokens].map(([token, client]) => ({ hash: sha(token), client }));

/**
 * Ambil token dari header. Diterima: "Bearer <token>" (standar), dan juga bila yang ditempel
 * adalah entri lengkap dari .env ("trainer-vscode:<token>") atau ada "Bearer" ganda.
 */
function extractToken(header: string | undefined): string | null {
  let v = (header ?? "").trim();
  while (/^Bearer\s+/i.test(v)) v = v.replace(/^Bearer\s+/i, "").trim();
  if (!v) return null;
  const i = v.indexOf(":");
  return i > 0 ? v.slice(i + 1).trim() : v;
}

function bearerAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractToken(req.headers.authorization);
  // bandingkan hash dengan timingSafeEqual (waktu konstan), cek semua token tanpa berhenti lebih awal
  const h = token ? sha(token) : null;
  const hit = h ? known.reduce<string | null>((found, k) => (timingSafeEqual(k.hash, h) ? k.client : found), null) : null;
  if (!hit) {
    const raw = req.headers.authorization ?? "";
    const reason = !raw.trim()
      ? "header Authorization tidak ada"
      : /\$\{|^Bearer\s*$/i.test(raw.trim())
        ? "token kosong (variabel lingkungan DB_MCP_TOKEN belum terisi di VS Code?)"
        : token ? "token salah" : "token kosong";
    console.warn(JSON.stringify({ type: "auth_failed", at: new Date().toISOString(), reason, ip: req.ip, ua: req.headers["user-agent"] }));
    // Sengaja 403, BUKAN 401: klien seperti VS Code menganggap 401 sebagai tanda server memakai OAuth,
    // lalu mencoba registrasi klien dan meminta "client ID". Server ini memakai token statis, bukan OAuth.
    res.status(403).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: `Forbidden: ${reason}. Kirim header "Authorization: Bearer <token>" sesuai MCP_TOKENS di .env.` },
      id: null,
    });
    return;
  }
  res.locals.caller = { client: hit, remoteAddr: req.ip, userAgent: req.headers["user-agent"] } satisfies Caller;
  next();
}

// ------------------------------------------------------------------ rate limit sederhana per klien
const hits = new Map<string, { windowStart: number; count: number }>();
function rateLimit(_req: Request, res: Response, next: NextFunction) {
  const client = (res.locals.caller as Caller).client;
  const now = Date.now();
  const h = hits.get(client);
  if (!h || now - h.windowStart > 60_000) hits.set(client, { windowStart: now, count: 1 });
  else if (++h.count > config.RATE_LIMIT_PER_MINUTE) {
    res.status(429).json({ jsonrpc: "2.0", error: { code: -32002, message: "Too many requests" }, id: null });
    return;
  }
  next();
}

// ------------------------------------------------------------------ endpoint MCP (streamable HTTP, stateless)
app.post("/mcp", bearerAuth, rateLimit, async (req: Request, res: Response) => {
  const caller = res.locals.caller as Caller;
  // Catat setiap tools/call di stdout SEBELUM validasi SDK, supaya argumen yang ditolak skema pun terlihat.
  for (const m of Array.isArray(req.body) ? req.body : [req.body]) {
    if (m?.method === "tools/call") {
      console.log(JSON.stringify({ type: "tool_request", at: new Date().toISOString(), client: caller.client, tool: m.params?.name, args: m.params?.arguments }));
    }
  }
  const server = buildServer(caller);
  const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error(JSON.stringify({ type: "mcp_error", error: String(err) }));
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error" }, id: null });
  }
});

// Mode stateless: tidak ada stream GET / sesi untuk dihapus.
const notAllowed = (_req: Request, res: Response) =>
  res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed" }, id: null });
app.get("/mcp", bearerAuth, notAllowed);
app.delete("/mcp", bearerAuth, notAllowed);

// Server ini tidak memakai OAuth. Jawab 404 yang jelas untuk penemuan metadata OAuth.
app.get(/^\/\.well-known\/oauth-.*/, (_req, res) => {
  res.status(404).json({ error: "not_found", message: "db-mcp tidak memakai OAuth; gunakan header Authorization: Bearer <token>." });
});

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

const httpServer = app.listen(config.PORT, config.HOST, () => {
  console.log(
    `db-mcp mendengarkan di http://${config.HOST}:${config.PORT}/mcp ` +
      `(klien terdaftar: ${[...config.tokens.values()].join(", ")})`,
  );
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    httpServer.close(() => void closePools().then(() => process.exit(0)));
  });
}
