#!/usr/bin/env bash
set -euo pipefail

# Verified backup wrapper around backend/gramsrv/cmd/gramsrv-backup.
# Captures PostgreSQL, Redis, data/ (media + RSA identity), and config,
# then verifies SHA256SUMS + manifest and prunes old snapshots.
#
# Usage:
#   bash scripts/backup-gramsrv.sh [/srv/backups/oprygram] [retention_days]

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GRAMSRV="$ROOT/backend/gramsrv"
BACKUP_ROOT="${1:-/srv/backups/oprygram}"
RETENTION_DAYS="${2:-14}"
PG_CONTAINER="${PG_CONTAINER:-telesrv-postgres}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="$BACKUP_ROOT/$STAMP"
BIN="${GRAMSRV_BACKUP_BIN:-$BACKUP_ROOT/bin/gramsrv-backup}"

if [ ! -d "$GRAMSRV/cmd/gramsrv-backup" ]; then
  echo "Error: backend/gramsrv submodule missing. Run: git submodule update --init --recursive" >&2
  exit 1
fi

mkdir -p "$BACKUP_ROOT" "$(dirname "$BIN")"
chmod 700 "$BACKUP_ROOT"

if [ ! -x "$BIN" ]; then
  command -v go >/dev/null || { echo "Error: Go toolchain required to build gramsrv-backup." >&2; exit 1; }
  echo "Building gramsrv-backup..."
  (cd "$GRAMSRV" && go build -o "$BIN" ./cmd/gramsrv-backup)
fi

echo "Capturing backup to $OUT..."
"$BIN" backup \
  --out "$OUT" \
  --component server \
  --include-data \
  --pg-tools docker \
  --pg-container-server "$PG_CONTAINER"

echo "Verifying backup integrity..."
"$BIN" verify --from "$OUT"

if [[ "$RETENTION_DAYS" =~ ^[0-9]+$ ]] && [ "$RETENTION_DAYS" -gt 0 ]; then
  find "$BACKUP_ROOT" -mindepth 1 -maxdepth 1 -type d -name '20*Z' -mtime +"$RETENTION_DAYS" -exec rm -rf {} +
fi

echo "Backup completed and verified: $OUT"
echo "Reminder: bundles contain production secrets (.env, RSA keys). Encrypt off-host copies."
