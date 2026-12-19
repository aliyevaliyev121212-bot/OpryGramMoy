#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$BASH_SOURCE")/.." && pwd)"
CLIENT="$ROOT/android/gramsrv-telegram"

if [ -z "$OPRYGRAM_BOOTSTRAP_HOST" ] || [ -z "$OPRYGRAM_APP_ID" ] || [ -z "$OPRYGRAM_APP_HASH" ]; then
  echo "Set OPRYGRAM_BOOTSTRAP_HOST, OPRYGRAM_APP_ID, and OPRYGRAM_APP_HASH first." >&2
  exit 1
fi

PORT="$OPRYGRAM_BOOTSTRAP_PORT"
if [ -z "$PORT" ]; then PORT=2398; fi

if [[ ! "$OPRYGRAM_BOOTSTRAP_HOST" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "Bootstrap host must be a DNS name or IPv4 address (no scheme or port)." >&2
  exit 1
fi
if [[ ! "$PORT" =~ ^[0-9]+$ ]] || (( PORT < 1 || PORT > 65535 )); then
  echo "Bootstrap port must be between 1 and 65535." >&2
  exit 1
fi
if [[ ! "$OPRYGRAM_APP_ID" =~ ^[0-9]+$ ]]; then
  echo "OPRYGRAM_APP_ID must be numeric." >&2
  exit 1
fi
if [[ ! -f "$CLIENT/TMessagesProj/jni/tgnet/ConnectionsManager.cpp" || ! -f "$CLIENT/TMessagesProj/src/main/java/org/telegram/messenger/BuildVars.java" ]]; then
  echo "Android submodule is missing. Run: git submodule update --init --recursive" >&2
  exit 1
fi

export OPRYGRAM_BOOTSTRAP_HOST OPRYGRAM_APP_ID OPRYGRAM_APP_HASH CLIENT
export OPRYGRAM_BOOTSTRAP_PORT="$PORT"
python3 - <<'PY'
import os
import re
from pathlib import Path

root = Path(os.environ["CLIENT"])
host = os.environ["OPRYGRAM_BOOTSTRAP_HOST"]
port = os.environ["OPRYGRAM_BOOTSTRAP_PORT"]
app_id = os.environ["OPRYGRAM_APP_ID"]
app_hash = os.environ["OPRYGRAM_APP_HASH"]

def replace_one(path, pattern, replacement, label):
    data = path.read_text()
    updated, count = re.subn(pattern, replacement, data, count=1, flags=re.MULTILINE)
    if count == 0 and replacement in data:
        return
    if count != 1:
        raise SystemExit("Could not safely patch " + label + " in " + str(path))
    path.write_text(updated)

replace_one(
    root / "TMessagesProj/jni/tgnet/ConnectionsManager.cpp",
    r'TcpAddress\("10\.172\.61\.102",\s*2398,\s*TcpAddressFlagStatic,\s*""\)',
    'TcpAddress("' + host + '", ' + port + ', TcpAddressFlagStatic, "")',
    "bootstrap DC address",
)
replace_one(
    root / "TMessagesProj/src/main/java/org/telegram/messenger/BuildVars.java",
    r'public static int APP_ID = [0-9]+;',
    'public static int APP_ID = ' + app_id + ';',
    "application ID",
)
replace_one(
    root / "TMessagesProj/src/main/java/org/telegram/messenger/BuildVars.java",
    r'public static String APP_HASH = "[^"]*";',
    'public static String APP_HASH = "' + app_hash + '";',
    "application hash",
)
replace_one(
    root / "gradle.properties",
    r'^APP_PACKAGE=.*$',
    'APP_PACKAGE=com.oprygram.messenger',
    "Android application package",
)
replace_one(
    root / "TMessagesProj_App/build.gradle",
    r'applicationIdSuffix "\.beta"',
    'applicationIdSuffix ".debug"',
    "debug application ID suffix",
)
print("Applied local OpryGram development settings.")
print("Bootstrap endpoint and app credentials were not printed.")
print("Firebase/push, OAuth, billing, branding, and release signing still require separate configuration.")
PY
