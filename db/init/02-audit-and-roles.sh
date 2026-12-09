#!/bin/sh
# Membuat schema audit + dua role database dengan hak minimal.
#  - mcp_readonly : dipakai tool MCP. Read-only, timeout 5 detik, hanya SELECT pada 3 VIEW yang sudah dimasking.
#  - mcp_audit    : dipakai pencatat audit. Hanya INSERT ke audit.mcp_access (tidak bisa membaca data nasabah).
# Password diambil dari environment (.env), bukan ditulis di file ini.
set -eu

: "${MCP_DB_READONLY_PASSWORD:?MCP_DB_READONLY_PASSWORD wajib diisi}"
: "${MCP_DB_AUDIT_PASSWORD:?MCP_DB_AUDIT_PASSWORD wajib diisi}"

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v ro_pw="$MCP_DB_READONLY_PASSWORD" -v audit_pw="$MCP_DB_AUDIT_PASSWORD" <<'SQL'
CREATE SCHEMA IF NOT EXISTS audit;
CREATE TABLE IF NOT EXISTS audit.mcp_access (
  id          bigserial PRIMARY KEY,
  at          timestamptz NOT NULL DEFAULT now(),
  client      varchar(64) NOT NULL,   -- nama klien dari MCP_TOKENS (mis. trainer-vscode)
  tool        varchar(64) NOT NULL,
  args        jsonb NOT NULL,
  outcome     varchar(16) NOT NULL,   -- ok | invalid | error
  row_count   int,
  latency_ms  int,
  remote_addr varchar(64),
  user_agent  varchar(256),
  error       text
);

CREATE ROLE mcp_readonly LOGIN PASSWORD :'ro_pw';
ALTER ROLE mcp_readonly SET default_transaction_read_only = on;
ALTER ROLE mcp_readonly SET statement_timeout = '5s';
REVOKE ALL ON SCHEMA public FROM mcp_readonly;
GRANT USAGE ON SCHEMA core TO mcp_readonly;
GRANT SELECT ON core.v_customer_profile, core.v_accounts, core.v_transactions TO mcp_readonly;

CREATE ROLE mcp_audit LOGIN PASSWORD :'audit_pw';
GRANT USAGE ON SCHEMA audit TO mcp_audit;
GRANT INSERT ON audit.mcp_access TO mcp_audit;
GRANT USAGE ON SEQUENCE audit.mcp_access_id_seq TO mcp_audit;
SQL
