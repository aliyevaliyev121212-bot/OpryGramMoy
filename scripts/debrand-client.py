#!/usr/bin/env python3
"""Remove upstream Telegram credentials/integrations from BuildVars.java
and optionally replace the development MTProto RSA public key in Handshake.cpp.

Safe to re-run (idempotent). Never prints secret key material.
"""
import os
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLIENT = Path(os.environ.get("OPRYGRAM_CLIENT_DIR", str(ROOT / "android" / "gramsrv-telegram")))
BUILD_VARS = CLIENT / "TMessagesProj" / "src" / "main" / "java" / "org" / "telegram" / "messenger" / "BuildVars.java"
HANDSHAKE = CLIENT / "TMessagesProj" / "jni" / "tgnet" / "Handshake.cpp"

PLAYSTORE_URL = os.environ.get("OPRYGRAM_PLAYSTORE_URL", "").strip()
HUAWEI_URL = os.environ.get("OPRYGRAM_HUAWEI_STORE_URL", "").strip()
RSA_PUBKEY_FILE = os.environ.get("OPRYGRAM_RSA_PUBKEY_FILE", "").strip()
RSA_FINGERPRINT = os.environ.get("OPRYGRAM_RSA_FINGERPRINT", "").strip()


def replace_one(text: str, pattern: str, replacement: str, label: str) -> str:
    updated, count = re.subn(pattern, replacement, text, count=1, flags=re.MULTILINE)
    if count == 0 and replacement in text:
        return text
    if count != 1:
        raise SystemExit(f"Could not safely patch {label} (matches={count}).")
    return updated


def patch_build_vars(path: Path) -> None:
    if not path.is_file():
        raise SystemExit(f"BuildVars.java not found: {path}")
    text = path.read_text(encoding="utf-8")

    # Neutralize upstream Telegram/Google/Huawei keys and store/auth integrations.
    text = replace_one(
        text,
        r'public static String SAFETYNET_KEY = "[^"]*";',
        'public static String SAFETYNET_KEY = "";',
        "SAFETYNET_KEY",
    )
    text = replace_one(
        text,
        r'public static String GOOGLE_AUTH_CLIENT_ID = "[^"]*";',
        'public static String GOOGLE_AUTH_CLIENT_ID = "";',
        "GOOGLE_AUTH_CLIENT_ID",
    )
    text = replace_one(
        text,
        r'public static String HUAWEI_APP_ID = "[^"]*";',
        'public static String HUAWEI_APP_ID = "";',
        "HUAWEI_APP_ID",
    )
    text = replace_one(
        text,
        r'public static String PLAYSTORE_APP_URL = "[^"]*";',
        f'public static String PLAYSTORE_APP_URL = "{PLAYSTORE_URL}";',
        "PLAYSTORE_APP_URL",
    )
    text = replace_one(
        text,
        r'public static String HUAWEI_STORE_URL = "[^"]*";',
        f'public static String HUAWEI_STORE_URL = "{HUAWEI_URL}";',
        "HUAWEI_STORE_URL",
    )
    text = replace_one(
        text,
        r'public static boolean IS_BILLING_UNAVAILABLE = (?:true|false);',
        'public static boolean IS_BILLING_UNAVAILABLE = true;',
        "IS_BILLING_UNAVAILABLE",
    )
    text = replace_one(
        text,
        r'public static boolean SUPPORTS_PASSKEYS = (?:true|false);',
        'public static boolean SUPPORTS_PASSKEYS = false;',
        "SUPPORTS_PASSKEYS",
    )
    text = replace_one(
        text,
        r'public static boolean CHECK_UPDATES = (?:true|false);',
        'public static boolean CHECK_UPDATES = false;',
        "CHECK_UPDATES",
    )
    text = replace_one(
        text,
        r'"org\.telegram\.messenger\.beta"\.equals\(ApplicationLoader\.applicationContext\.getPackageName\(\)\)',
        '"com.focusgram.messenger.debug".equals(ApplicationLoader.applicationContext.getPackageName())',
        "isBetaApp package check",
    )

    path.write_text(text, encoding="utf-8")
    print("Debranded BuildVars.java (keys/OAuth/billing/passkeys/updates/package check).")


def patch_production_rsa(path: Path, pem_file: str, fingerprint: str) -> None:
    if not pem_file and not fingerprint:
        return
    if not pem_file or not fingerprint:
        raise SystemExit("Both OPRYGRAM_RSA_PUBKEY_FILE and OPRYGRAM_RSA_FINGERPRINT must be set together.")
    if not re.fullmatch(r"0x[0-9a-fA-F]{16}", fingerprint):
        raise SystemExit("OPRYGRAM_RSA_FINGERPRINT must look like 0x0123456789abcdef.")
    pem_path = Path(pem_file)
    if not pem_path.is_file():
        raise SystemExit(f"RSA public key file not found: {pem_path}")
    pem_lines = [line.strip() for line in pem_path.read_text(encoding="utf-8").splitlines() if line.strip()]
    if len(pem_lines) < 3 or pem_lines[0] != "-----BEGIN RSA PUBLIC KEY-----" or pem_lines[-1] != "-----END RSA PUBLIC KEY-----":
        raise SystemExit("RSA public key file must be a PKCS#1 PEM (-----BEGIN RSA PUBLIC KEY-----).")

    if not path.is_file():
        raise SystemExit(f"Handshake.cpp not found: {path}")
    text = path.read_text(encoding="utf-8")

    cpp_lines = []
    for i, line in enumerate(pem_lines):
        suffix = "\\n\"" if i < len(pem_lines) - 1 else "\""
        if i == 0:
            cpp_lines.append(f'                serverPublicKeys.emplace_back("{line}{suffix}')
        else:
            cpp_lines.append(f'                                              "{line}{suffix}')
    cpp_block = "\n".join(cpp_lines) + ");\n                serverPublicKeysFingerprints.push_back(" + fingerprint.lower() + ");"

    pattern = (
        r'                serverPublicKeys\.emplace_back\("-----BEGIN RSA PUBLIC KEY-----\\n".*?'
        r'-----END RSA PUBLIC KEY-----"\);\s*'
        r'serverPublicKeysFingerprints\.push_back\(0x[0-9a-fA-F]+\);'
    )
    updated, count = re.subn(pattern, lambda _m: cpp_block, text, count=1, flags=re.DOTALL)
    if count != 1:
        raise SystemExit(f"Could not safely patch RSA key block in {path} (matches={count}).")
    path.write_text(updated, encoding="utf-8")
    print(f"Replaced MTProto RSA public key in Handshake.cpp (fingerprint {fingerprint.lower()}).")


def main() -> None:
    patch_build_vars(BUILD_VARS)
    patch_production_rsa(HANDSHAKE, RSA_PUBKEY_FILE, RSA_FINGERPRINT)


if __name__ == "__main__":
    main()
