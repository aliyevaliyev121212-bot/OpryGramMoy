#!/usr/bin/env python3
"""Apply FocusGram app display name and launcher icon to the pinned Android client."""
from pathlib import Path
import shutil
import re

root = Path(__file__).resolve().parents[1]
client = root / "android" / "gramsrv-telegram"
res = client / "TMessagesProj" / "src" / "main" / "res"
manifest = client / "TMessagesProj" / "src" / "main" / "AndroidManifest.xml"
icon_source = root / "assets" / "focusgram-icon.png"
drawable = res / "drawable-nodpi" / "focusgram_launcher.png"

if not manifest.is_file():
    raise SystemExit(f"Android manifest not found: {manifest}. Initialize submodules first.")

# Keep the launcher label consistent in every translated Android resource set.
string_files = sorted(res.glob("values*/strings.xml"))
if not string_files:
    raise SystemExit(f"No Android strings.xml resources found under {res}")
for strings in string_files:
    content = strings.read_text(encoding="utf-8")
    changed = False
    for key in ("AppName", "AppNameBeta"):
        pattern = rf'(<string\s+name="{key}"(?:\s+[^>]*)?>)(.*?)(</string>)'
        updated, count = re.subn(
            pattern, rf'\g<1>FocusGram\g<3>', content, count=1, flags=re.DOTALL
        )
        if count:
            content = updated
            changed = True
    if changed:
        strings.write_text(content, encoding="utf-8")

# Use the user-provided FocusGram artwork as the launcher icon.
if not icon_source.is_file():
    raise SystemExit(f"FocusGram icon source not found: {icon_source}")
drawable.parent.mkdir(parents=True, exist_ok=True)
shutil.copy2(icon_source, drawable)

manifest_text = manifest.read_text(encoding="utf-8")
alias = re.search(
    r'<activity-alias\b(?:(?!</activity-alias>).)*android:name="org\.telegram\.messenger\.DefaultIcon"(?:(?!</activity-alias>).)*</activity-alias>',
    manifest_text,
    re.DOTALL,
)
if not alias:
    raise SystemExit("Could not locate DefaultIcon launcher alias; refusing to patch manifest.")
block = alias.group(0)
for attr in ("icon", "roundIcon"):
    pattern = rf'android:{attr}="[^"]*"'
    replacement = f'android:{attr}="@drawable/focusgram_launcher"'
    if re.search(pattern, block):
        block = re.sub(pattern, replacement, block, count=1)
    else:
        block = block.replace(
            "android:exported=", replacement + "\n            android:exported=", 1
        )
manifest.write_text(
    manifest_text[:alias.start()] + block + manifest_text[alias.end():],
    encoding="utf-8",
)

print(f"FocusGram app name applied to {len(string_files)} locale resource files.")
print("FocusGram launcher icon applied.")
