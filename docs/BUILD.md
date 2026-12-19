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

## Build validation

After the integration changes are made, first build a debug variant and test it against an isolated private server. Do not configure release signing or publish an artifact until the compatibility and security checks in [CLIENT_INTEGRATION.md](CLIENT_INTEGRATION.md) pass.
