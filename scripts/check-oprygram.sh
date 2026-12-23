#!/usr/bin/env bash
set -euo pipefail

# Local workspace verification for FocusGramMoy (no Android SDK or submodules needed).
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "1) Checking shell scripts syntax..."
for f in scripts/*.sh; do
  bash -n "$f"
done

echo "2) Checking Python scripts syntax..."
for f in scripts/*.py; do
  python3 -m py_compile "$f"
done
rm -rf scripts/__pycache__

echo "3) Checking catalog/gifts.json and referenced images..."
python3 - <<'PY'
import json
from pathlib import Path

cat = json.loads(Path("catalog/gifts.json").read_text(encoding="utf-8"))
gifts = cat.get("gifts", [])
assert len(gifts) > 0, "catalog/gifts.json has no gifts"
missing = []
for g in gifts:
    img = g.get("image", "").lstrip("/")
    p = Path("assets") / img
    if not p.is_file():
        missing.append(str(p))
assert not missing, f"Missing gift images: {missing[:5]}"
nft_svgs = sorted(Path("assets/nft").glob("*.svg"))
star_svgs = sorted(Path("assets/stars").glob("*.svg"))
assert len(nft_svgs) >= 8, f"Expected >=8 NFT SVGs, found {len(nft_svgs)}"
assert len(star_svgs) >= 1, f"Expected >=1 star SVGs, found {len(star_svgs)}"
print(f"OK: {len(gifts)} gifts verified, {len(nft_svgs)} NFT SVGs, {len(star_svgs)} star SVGs.")
PY

echo "4) Testing scripts/debrand-client.py against fixture (including idempotency and production RSA key)..."
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/TMessagesProj/src/main/java/org/telegram/messenger" "$TMP/TMessagesProj/jni/tgnet"

cat > "$TMP/TMessagesProj/src/main/java/org/telegram/messenger/BuildVars.java" <<'JAVA'
public class BuildVars {
    public static boolean CHECK_UPDATES = true;
    public static int APP_ID = 4;
    public static String APP_HASH = "014b35b6184100b085b0d0572f9b5103";
    public static String SAFETYNET_KEY = "AIzaSyFAKE";
    public static String PLAYSTORE_APP_URL = "https://play.google.com/store/apps/details?id=org.telegram.messenger";
    public static String HUAWEI_STORE_URL = "https://appgallery.huawei.com/app/C101184875";
    public static String GOOGLE_AUTH_CLIENT_ID = "123.apps.googleusercontent.com";
    public static String HUAWEI_APP_ID = "101184875";
    public static boolean IS_BILLING_UNAVAILABLE = false;
    public static boolean SUPPORTS_PASSKEYS = true;
    public static boolean isBetaApp() {
        betaApp = ApplicationLoader.applicationContext != null && "org.telegram.messenger.beta".equals(ApplicationLoader.applicationContext.getPackageName());
        return betaApp;
    }
}
JAVA

cat > "$TMP/TMessagesProj/jni/tgnet/Handshake.cpp" <<'CPP'
            if (serverPublicKeys.empty()) {
                serverPublicKeys.emplace_back("-----BEGIN RSA PUBLIC KEY-----\n"
                                              "MIIBCgKCAQEAOLDTEST\n"
                                              "-----END RSA PUBLIC KEY-----");
                serverPublicKeysFingerprints.push_back(0x9dbe5a4c45febeff);
            }
CPP

cat > "$TMP/prod.pub" <<'PEM'
-----BEGIN RSA PUBLIC KEY-----
MIIBCgKCAQEAOPRYGRAMNEW
-----END RSA PUBLIC KEY-----
PEM

OPRYGRAM_CLIENT_DIR="$TMP" python3 scripts/debrand-client.py
# Second run proves idempotency
OPRYGRAM_CLIENT_DIR="$TMP" OPRYGRAM_RSA_PUBKEY_FILE="$TMP/prod.pub" OPRYGRAM_RSA_FINGERPRINT="0x0123456789abcdef" python3 scripts/debrand-client.py

BV="$TMP/TMessagesProj/src/main/java/org/telegram/messenger/BuildVars.java"
HS="$TMP/TMessagesProj/jni/tgnet/Handshake.cpp"
grep -q 'SAFETYNET_KEY = "";' "$BV"
grep -q 'GOOGLE_AUTH_CLIENT_ID = "";' "$BV"
grep -q 'HUAWEI_APP_ID = "";' "$BV"
grep -q 'PLAYSTORE_APP_URL = "";' "$BV"
grep -q 'IS_BILLING_UNAVAILABLE = true;' "$BV"
grep -q 'SUPPORTS_PASSKEYS = false;' "$BV"
grep -q 'CHECK_UPDATES = false;' "$BV"
grep -q '"com.focusgram.messenger.debug".equals' "$BV"
grep -q 'MIIBCgKCAQEAOPRYGRAMNEW' "$HS"
grep -q '0x0123456789abcdef' "$HS"

echo "5) Testing scripts/patch-android-features.py against fixture..."
TMP_ANDROID=$(mktemp -d)
mkdir -p "$TMP_ANDROID/TMessagesProj/src/main"
OPRYGRAM_CLIENT_DIR="$TMP_ANDROID" python3 scripts/patch-android-features.py
test -f "$TMP_ANDROID/TMessagesProj/src/main/assets/focusgram/gifts.json"
test -f "$TMP_ANDROID/TMessagesProj/src/main/assets/focusgram/nft/01_golden_star.svg"
test -f "$TMP_ANDROID/TMessagesProj/src/main/java/com/focusgram/ui/NftOrbitView.java"
test -f "$TMP_ANDROID/TMessagesProj/src/main/java/com/focusgram/ui/FocusGramCatalog.java"
test -f "$TMP_ANDROID/TMessagesProj/src/main/java/com/focusgram/ui/FocusGramFonts.java"
rm -rf "$TMP_ANDROID"

echo "6) Checking submodule pins match docs/UPSTREAMS.md..."
GRAMSRV_PIN=$(git ls-tree HEAD backend/gramsrv | awk '{print $3}')
CLIENT_PIN=$(git ls-tree HEAD android/gramsrv-telegram | awk '{print $3}')
if [ -n "$GRAMSRV_PIN" ]; then grep -q "$GRAMSRV_PIN" docs/UPSTREAMS.md; fi
if [ -n "$CLIENT_PIN" ]; then grep -q "$CLIENT_PIN" docs/UPSTREAMS.md; fi

echo "All FocusGramMoy checks passed."
