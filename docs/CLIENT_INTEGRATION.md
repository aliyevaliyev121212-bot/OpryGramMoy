# Android client integration plan

## Current candidate

The initial Android source base is `android/gramsrv-telegram`. It remains a Telegram-derived Android project. The local setup script now changes the Android launcher/display name strings (`AppName` and `AppNameBeta`) to `FocusGram`; launcher artwork and deeper Telegram-specific identity integrations still require replacement.

The pinned source contains Telegram-specific defaults:

- `BuildVars.java` uses Telegram's application ID/hash and Telegram store/auth identifiers.
- Root `gradle.properties` defaults `APP_PACKAGE` to `org.telegram.messenger`.
- The debug application variant adds the `.beta` suffix.
- `ConnectionsManager.cpp::initDatacenters()` bootstraps DC 2 at `10.172.61.102:2398`, a private-network address that must be replaced for the FocusGram deployment.
- The source search found no literal `gramsrv` references, so compatibility must be tested rather than assumed.

## Positive compatibility finding

The RSA public key embedded in the pinned Android client's `TMessagesProj/jni/tgnet/Handshake.cpp` exactly matches gramsrv's pinned development key at `backend/gramsrv/deploy/docker/assets/test-server-rsa.pub`. The corresponding fingerprint in the client also matches the server's development identity. This is a useful starting point for private development testing.

Do not reuse the development key for production. Generate and protect a separate production server identity, then update the client's trusted public key and fingerprint through a reviewed build.

## Required identity changes

- Application ID: `com.focusgram.messenger` for release; use a clearly separated debug suffix if needed.
- App display name: the local setup script sets `AppName` and `AppNameBeta` to `FocusGram`. Launcher artwork is not yet replaced.
- Replace Telegram logos, names, store links, deep links, update endpoints, and support contacts.
- Generate FocusGram signing keys outside the repository. Do not use the upstream dummy keystore.
- Configure FocusGram-owned Firebase/push services or explicitly disable unsupported push flows.
- For the pinned gramsrv revision, API ID `4` is classified as Android and `auth.sendCode` records the API ID without validating the app hash; the local helper therefore uses ID `4` plus a clearly marked development hash. Recheck this behavior if the server revision changes. Never ship the upstream Telegram app hash or its Google/Firebase credentials.
- Disable Telegram-only passkey, billing, store, and OAuth integrations until they have FocusGram-owned configuration.

## Private-server connectivity

The pinned gramsrv README says stock Telegram clients need a private-server endpoint and RSA-key configuration. The development RSA key is already aligned, but the initial bootstrap address in the Android client is not.

Required work:

1. Replace `10.172.61.102:2398` in `TMessagesProj/jni/tgnet/ConnectionsManager.cpp::initDatacenters()` with the actual FocusGram test-server host and MTProto port.
2. Keep the matching development RSA key only for isolated test builds.
3. Confirm the server's `help.getConfig` response advertises reachable DC addresses for the Android device.
4. Verify login/OTP delivery, session persistence, and account recovery.
5. Verify updates, media transfer, CDN behavior, and push notifications.

Do not hardcode private keys, OTP secrets, or production credentials into the APK or Git history. A server hostname/IP and port are deployment configuration, not a substitute for the RSA trust key.

## Build baseline

The pinned client uses Gradle 8.13, Android Gradle Plugin 8.13.2, SDK 36, NDK 27.2.12479018, and CMake 3.22.1. See [BUILD.md](BUILD.md).

## Compatibility gate

Build a minimal debug client and connect it only to an isolated private server. Verify registration/login, message send/receive, reconnect, media, groups/channels, multi-device updates, and error handling before implementing extra UI features.

## exteraGram

Use exteraGram initially as a visual/feature reference only. Its repository is GPL-3.0-or-later with additional terms, while the selected Android base's checked-in LICENSE is GPL version 2. Do not copy exteraGram source into this client unless a compatible licensing strategy is established. UI ideas can be independently implemented without copying its code.
