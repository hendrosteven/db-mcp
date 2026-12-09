#!/bin/sh
# Membuat .env dengan password dan token acak. Tidak menimpa .env yang sudah ada.
set -eu
cd "$(dirname "$0")/.."
if [ -f .env ]; then echo ".env sudah ada, tidak diubah."; exit 0; fi
rnd() { openssl rand -hex "$1"; }
VSCODE_TOKEN=$(rnd 32)
INSPECTOR_TOKEN=$(rnd 32)
cat > .env <<ENV
POSTGRES_USER=dbmcp_owner
POSTGRES_PASSWORD=$(rnd 16)
POSTGRES_DB=core_banking_sintetis
MCP_DB_READONLY_PASSWORD=$(rnd 16)
MCP_DB_AUDIT_PASSWORD=$(rnd 16)
MCP_TOKENS=trainer-vscode:${VSCODE_TOKEN},inspector:${INSPECTOR_TOKEN}
MCP_PORT=3333
ALLOWED_HOSTS=localhost,127.0.0.1
RATE_LIMIT_PER_MINUTE=30
ENV
chmod 600 .env
echo ".env dibuat."
echo "Token VS Code  (trainer-vscode): ${VSCODE_TOKEN}"
echo "Token Inspector (inspector)    : ${INSPECTOR_TOKEN}"
echo "Untuk VS Code Copilot: export DB_MCP_TOKEN=<token trainer-vscode> lalu buka VS Code dengan: code .  (lihat README)"
