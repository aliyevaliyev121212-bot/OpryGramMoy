#!/usr/bin/env python3
"""Patch the checked-out upstream Android client for an isolated no-Firebase dev build."""
from pathlib import Path

root = Path(__file__).resolve().parents[1]
client = root / "android" / "gramsrv-telegram"
gradle = client / "TMessagesProj_App" / "build.gradle"
app_loader = client / "TMessagesProj_App" / "src" / "main" / "java" / "org" / "telegram" / "messenger" / "ApplicationLoaderImpl.java"
base_loader = client / "TMessagesProj" / "src" / "main" / "java" / "org" / "telegram" / "messenger" / "ApplicationLoader.java"

for path in (gradle, app_loader, base_loader):
    if not path.is_file():
        raise SystemExit(f"Android source not found: {path}. Run git submodule update --init --recursive.")

g = gradle.read_text(encoding="utf-8")
plugin_line = "apply plugin: 'com.google.gms.google-services'"
if plugin_line in g:
    g = g.replace(plugin_line, "// FocusGram local development: Firebase/Google Services disabled.", 1)
    gradle.write_text(g, encoding="utf-8")
elif "FocusGram local development: Firebase/Google Services disabled." not in g:
    raise SystemExit("Could not safely locate Google Services plugin line in app Gradle file.")

base_java = base_loader.read_text(encoding="utf-8")
expected_provider_method = "protected PushListenerController.IPushListenerServiceProvider onCreatePushProvider()"
if expected_provider_method not in base_java:
    raise SystemExit("Pinned ApplicationLoader does not expose the expected push-provider override; refusing to patch.")

java = app_loader.read_text(encoding="utf-8")
if "class ApplicationLoaderImpl extends ApplicationLoader" not in java:
    raise SystemExit("ApplicationLoaderImpl no longer extends ApplicationLoader; refusing to patch.")
marker = "// OPRYGRAM_DEV_PUSH_PROVIDER"
if marker not in java:
    pos = java.rfind("}")
    if pos < 0:
        raise SystemExit("Could not find ApplicationLoaderImpl class closing brace.")
    method = """
    // OPRYGRAM_DEV_PUSH_PROVIDER
    // Push notifications are intentionally disabled in local development builds.
    @Override
    protected PushListenerController.IPushListenerServiceProvider onCreatePushProvider() {
        return new PushListenerController.IPushListenerServiceProvider() {
            @Override
            public boolean hasServices() {
                return false;
            }

            @Override
            public String getLogTitle() {
                return "FocusGram development build (push disabled)";
            }

            @Override
            public void onRequestPushToken() {
                // No Firebase project is configured for this local test build.
            }

            @Override
            public int getPushType() {
                return PushListenerController.PUSH_TYPE_FIREBASE;
            }
        };
    }
"""
    java = java[:pos] + method + java[pos:]
    app_loader.write_text(java, encoding="utf-8")

# Remove the upstream Telegram Firebase configuration from this local checkout.
firebase = client / "TMessagesProj_App" / "google-services.json"
if firebase.exists():
    firebase.unlink()

print("Firebase/Google Services disabled for this local development checkout.")
print("Push notifications will not work in this build; configure FocusGram-owned push later.")
