#!/usr/bin/env python3
"""Apply the OpryGram display name to the pinned Android client."""
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
client = root / "android" / "gramsrv-telegram"
strings = client / "TMessagesProj" / "src" / "main" / "res" / "values" / "strings.xml"

if not strings.is_file():
    raise SystemExit(f"Android strings resource not found: {strings}. Initialize submodules first.")

content = strings.read_text(encoding="utf-8")
for key in ("AppName", "AppNameBeta"):
    pattern = rf'(<string\\s+name="{key}">)(.*?)(</string>)'
    updated, count = re.subn(pattern, rf'\\g<1>OpryGram\\g<3>', content, count=1, flags=re.DOTALL)
    if count == 0 and not re.search(pattern, content, flags=re.DOTALL):
        raise SystemExit(f"Could not locate {key} in {strings}")
    content = updated

strings.write_text(content, encoding="utf-8")
print("Android launcher/display name set to OpryGram.")
