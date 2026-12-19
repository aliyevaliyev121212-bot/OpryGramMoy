#!/usr/bin/env python3
"""Apply OpryGram launcher name and a minimal monochrome launcher icon."""
from pathlib import Path
import re

root = Path(__file__).resolve().parents[1]
client = root / "android" / "gramsrv-telegram"
strings = client / "TMessagesProj" / "src" / "main" / "res" / "values" / "strings.xml"
manifest = client / "TMessagesProj" / "src" / "main" / "AndroidManifest.xml"
drawable = client / "TMessagesProj" / "src" / "main" / "res" / "drawable" / "oprygram_launcher.xml"

for path in (strings, manifest):
    if not path.is_file():
        raise SystemExit(f"Android resource not found: {path}. Initialize submodules first.")

content = strings.read_text(encoding="utf-8")
for key in ("AppName", "AppNameBeta"):
    pattern = rf'(<string\\s+name="{key}">)(.*?)(</string>)'
    updated, count = re.subn(pattern, rf'\\g<1>OpryGram\\g<3>', content, count=1, flags=re.DOTALL)
    if count != 1 and not re.search(pattern, content, flags=re.DOTALL):
        raise SystemExit(f"Could not locate {key} in {strings}")
    content = updated
strings.write_text(content, encoding="utf-8")

# A simple black tile with a centered white O mark, implemented as a vector.
drawable.parent.mkdir(parents=True, exist_ok=True)
drawable.write_text("""<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path android:fillColor="#101010" android:pathData="M0,0h108v108h-108z"/>
    <path android:fillColor="#FFFFFF" android:fillType="evenOdd"
        android:pathData="M54,20a34,34 0,1 0,0 68a34,34 0,1 0,0 -68 M54,33a21,21 0,1 1,0 42a21,21 0,1 1,0 -42"/>
</vector>
""", encoding="utf-8")

manifest_text = manifest.read_text(encoding="utf-8")
alias = re.search(r'<activity-alias\\b(?:(?!</activity-alias>).)*android:name="org\\.telegram\\.messenger\\.DefaultIcon"(?:(?!</activity-alias>).)*</activity-alias>', manifest_text, re.DOTALL)
if not alias:
    raise SystemExit("Could not locate DefaultIcon launcher alias; refusing to patch manifest.")
block = alias.group(0)
for attr in ("icon", "roundIcon"):
    pattern = rf'android:{attr}="[^"]*"'
    replacement = f'android:{attr}="@drawable/oprygram_launcher"'
    if re.search(pattern, block):
        block = re.sub(pattern, replacement, block, count=1)
    else:
        block = block.replace("android:exported=", replacement + "\\n            android:exported=", 1)
manifest_text = manifest_text[:alias.start()] + block + manifest_text[alias.end():]
manifest.write_text(manifest_text, encoding="utf-8")

print("OpryGram display name and launcher icon applied.")
