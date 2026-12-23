#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

git submodule sync --recursive
git submodule update --init --recursive

test -f backend/gramsrv/go.mod || {
  echo "gramsrv source is missing; check submodule initialization." >&2
  exit 1
}

test -f android/gramsrv-telegram/gradlew || {
  echo "Android client source is missing; check submodule initialization." >&2
  exit 1
}

echo "FocusGram upstream sources are ready."
echo "Backend: backend/gramsrv"
echo "Android base: android/gramsrv-telegram"
