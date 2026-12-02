#!/usr/bin/env bash
# Starts the Webull MCP server with credentials from the project's .env (not your shell profile).
# Used by .mcp.json. Read-only toolsets only: account + market data, never trading.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -f "$ROOT/.env" ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line#export }"; line="${line%%[[:space:]]#*}"   # drop "export " and trailing "  # comment"
    [[ "$line" =~ ^[A-Za-z_][A-Za-z0-9_]*= ]] || continue
    k="${line%%=*}"; v="${line#*=}"
    v="${v%"${v##*[![:space:]]}"}"                     # trim trailing spaces
    v="${v#\"}"; v="${v%\"}"; v="${v#\'}"; v="${v%\'}" # strip quotes
    [[ -n "$v" ]] && export "$k=$v"                     # .env wins over stale shell exports
  done < "$ROOT/.env"
fi
export WEBULL_REGION_ID="${WEBULL_REGION_ID:-us}" WEBULL_ENVIRONMENT="${WEBULL_ENVIRONMENT:-prod}"
export WEBULL_TOOLSETS="account,market-data" WEBULL_TOKEN_DIR="${WEBULL_TOKEN_DIR:-$HOME/.webull-mcp}"
exec "$HOME/.local/bin/uvx" webull-openapi-mcp serve
