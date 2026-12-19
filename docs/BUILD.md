# Build prerequisites

This repository is currently a source-integration workspace. A distributable OpryGram APK is not ready.

## Android client baseline

The pinned Android source currently declares:

- Gradle wrapper: 8.13
- Android Gradle Plugin: 8.13.2
- Android SDK / compile SDK: 36
- Android NDK: 27.2.12479018
- CMake: 3.22.1
- Minimum Android version: API 23

Use a compatible Android Studio installation or JDK 17 with the Android command-line tools. The native build is large and requires substantial disk space and memory.

## Before attempting an OpryGram build

1. Initialize submodules with `git submodule update --init --recursive`.
2. Replace the upstream package ID and all Telegram branding/configuration.
3. Obtain OpryGram-owned API credentials and configure them locally only.
4. Configure OpryGram-owned Firebase/push credentials, or disable those integrations for the first development build.
5. Patch the client to use the private test server endpoint and its matching public RSA key.
6. Use a development-only signing key. Never publish with the upstream dummy keystore or credentials.

The upstream project contains Telegram-specific defaults, so an unmodified APK is not an OpryGram build and must not be distributed under the OpryGram name.

## Apply local development settings

On Windows, use the included PowerShell helper with its safe loopback development defaults:

```powershell
.\\scripts\\configure-android-dev.ps1
```

For Linux/macOS, the Bash helper is also available. It uses the same loopback defaults and accepts environment overrides. After the private test server is reachable, you may override the settings locally:

```bash
export OPRYGRAM_BOOTSTRAP_HOST="your-test-server.example"
export OPRYGRAM_BOOTSTRAP_PORT="2398"
export OPRYGRAM_APP_ID="your-app-id"
export OPRYGRAM_APP_HASH="your-app-hash"
bash scripts/configure-android-dev.sh
```

The script modifies only the checked-out Android submodule working tree. It does not commit credentials or changes back to the upstream repository. Re-run it after resetting/reinitializing the submodule. It changes the bootstrap address, app credentials, package ID, and debug suffix only; Firebase/push, OAuth, billing, full branding, and release signing remain separate work.

## Build validation

After the integration changes are made, first build a debug variant and test it against an isolated private server. Do not configure release signing or publish an artifact until the compatibility and security checks in [CLIENT_INTEGRATION.md](CLIENT_INTEGRATION.md) pass.
