#!/usr/bin/env bash
set -euo pipefail

# Generates a release PKCS12 keystore (outside git) and uploads Android signing
# secrets + optional SERVER_URL to GitHub Actions for FocusGramMoy.
#
# Usage:
#   bash scripts/setup-release-secrets.sh [https://api.your-domain.com]

SERVER_URL="${1:-}"
KEYSTORE_PATH="${KEYSTORE_PATH:-$HOME/.oprygrammoy-release.jks}"
KEY_ALIAS="${KEY_ALIAS:-oprygram}"
REPO="${GITHUB_REPO:-aliyevaliyev121212-bot/OpryGramMoy}"

command -v gh >/dev/null || { echo "Error: GitHub CLI (gh) is required." >&2; exit 1; }
command -v base64 >/dev/null || { echo "Error: base64 is required." >&2; exit 1; }
command -v python3 >/dev/null || { echo "Error: python3 is required." >&2; exit 1; }

rand_pass() {
  python3 -c 'import secrets; print(secrets.token_urlsafe(24))'
}

if [ -f "$KEYSTORE_PATH" ]; then
  echo "Refusing to overwrite existing keystore: $KEYSTORE_PATH" >&2
  exit 1
fi

KEYSTORE_PASSWORD="$(rand_pass)"
KEY_PASSWORD="$KEYSTORE_PASSWORD"
CI_UPLOAD_TOKEN="$(rand_pass)"

if command -v keytool >/dev/null; then
  keytool -genkeypair -v \
    -storetype PKCS12 \
    -keystore "$KEYSTORE_PATH" \
    -alias "$KEY_ALIAS" \
    -keyalg RSA \
    -keysize 2048 \
    -validity 10000 \
    -storepass "$KEYSTORE_PASSWORD" \
    -keypass "$KEY_PASSWORD" \
    -dname "CN=FocusGram, O=FocusGram, C=US"
elif command -v openssl >/dev/null; then
  TMP_KEY="$(mktemp)"
  TMP_CERT="$(mktemp)"
  trap 'rm -f "$TMP_KEY" "$TMP_CERT"' EXIT
  openssl req -x509 -newkey rsa:2048 -nodes \
    -keyout "$TMP_KEY" -out "$TMP_CERT" -days 10000 \
    -subj "/CN=FocusGram/O=FocusGram/C=US"
  openssl pkcs12 -export \
    -in "$TMP_CERT" -inkey "$TMP_KEY" \
    -name "$KEY_ALIAS" -out "$KEYSTORE_PATH" \
    -passout "pass:$KEYSTORE_PASSWORD"
else
  echo "Error: install keytool (openjdk-17) or openssl first." >&2
  exit 1
fi

chmod 600 "$KEYSTORE_PATH"

KS_B64="$(base64 < "$KEYSTORE_PATH" | tr -d '\n')"
printf '%s' "$KS_B64" | gh secret set -R "$REPO" ANDROID_KEYSTORE_BASE64
printf '%s' "$KEYSTORE_PASSWORD" | gh secret set -R "$REPO" ANDROID_KEYSTORE_PASSWORD
printf '%s' "$KEY_ALIAS" | gh secret set -R "$REPO" ANDROID_KEY_ALIAS
printf '%s' "$KEY_PASSWORD" | gh secret set -R "$REPO" ANDROID_KEY_PASSWORD
printf '%s' "$CI_UPLOAD_TOKEN" | gh secret set -R "$REPO" CI_UPLOAD_TOKEN

if [ -n "$SERVER_URL" ]; then
  gh variable set -R "$REPO" SERVER_URL --body "${SERVER_URL%/}"
  echo "Set GitHub variable SERVER_URL=${SERVER_URL%/}"
fi

cat <<EOF

Done. Release signing secrets uploaded to $REPO.

BACKUP THESE SECRETS SECURELY (OUTSIDE GIT):
  Keystore:          $KEYSTORE_PATH
  KEY_ALIAS:         $KEY_ALIAS
  KEYSTORE_PASSWORD: $KEYSTORE_PASSWORD
  CI_UPLOAD_TOKEN:   $CI_UPLOAD_TOKEN

Optional Telegram release channel publishing:
  gh secret set -R $REPO RELEASE_BOT_TOKEN
  gh secret set -R $REPO RELEASE_CHANNEL_ID
EOF
