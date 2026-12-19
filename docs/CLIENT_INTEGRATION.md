# Android client integration plan

## Current candidate

The initial Android source base is `android/gramsrv-telegram`. It is a Telegram-derived Android project, not an OpryGram client and not proven to be preconfigured for gramsrv.

The pinned source still contains Telegram-specific defaults:

- `BuildVars.java` uses Telegram's application ID/hash and Telegram store/auth identifiers.
- Root `gradle.properties` defaults `APP_PACKAGE` to `org.telegram.messenger`.
- The debug application variant adds the `.beta` suffix.
- Native `Handshake.cpp` embeds Telegram RSA public keys and fingerprints.
- The source search found no `gramsrv` references.

Treat this as a generic Android client base. We must implement and test the private-server patch ourselves.

## Required identity changes

- Application ID: `com.oprygram.messenger` (including debug/test variants; no accidental Telegram package suffix).
- App display name and launcher resources: OpryGram.
- Replace Telegram logos, names, store links, deep links, update endpoints, and support contacts.
- Generate OpryGram signing keys outside the repository.
- Configure OpryGram-owned Firebase/push services or explicitly disable unsupported push flows.
- Obtain OpryGram's own API ID/hash where required. Never ship the upstream Telegram values from `BuildVars.java`.
- Disable Telegram-only passkey, billing, store, and OAuth integrations until they have OpryGram-owned configuration.

## Private-server connectivity

The pinned gramsrv README states that stock Telegram clients trust Telegram production data centers and RSA keys. A private-server client needs the server-specific endpoint and matching public-key configuration.

Relevant client implementation points identified in the pinned source:

1. `TMessagesProj/jni/tgnet/Handshake.cpp` — embedded RSA public keys and fingerprints.
2. `TMessagesProj/jni/tgnet/Datacenter.cpp` and `ConnectionsManager.cpp` — datacenter address storage and connection routing.
3. `TMessagesProj/src/main/java/org/telegram/tgnet/ConnectionsManager.java` — Java bridge for applying datacenter addresses.
4. `TMessagesProj/src/main/java/org/telegram/messenger/BuildVars.java` — app API credentials and Telegram-specific service identifiers.

The gramsrv repository includes a development test public key. Use it only for a private development build and verify the matching fingerprint from the actual key material. Never put a server private key in the Android app or repository. Production must use a separately generated server identity.

Do not hardcode OTP secrets, production hosts, or credentials into the APK or Git history.

## Compatibility gate

Build a minimal debug client and connect it only to an isolated private server. Verify registration/login, message send/receive, reconnect, media, groups/channels, multi-device updates, and error handling before implementing extra UI features.

## exteraGram

Use exteraGram initially as a visual/feature reference only. Its repository is GPL-3.0-or-later with additional terms, while the selected Android base's checked-in LICENSE is GPL version 2. Do not copy exteraGram source into this client unless a compatible licensing strategy is established. UI ideas can be independently implemented without copying its code.
