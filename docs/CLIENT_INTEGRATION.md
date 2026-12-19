# Android client integration plan

## Current candidate

The initial Android source base is `android/gramsrv-telegram`. It is a Telegram-derived Android project, not an OpryGram client and not proven to be preconfigured for gramsrv.

The pinned source still contains Telegram-specific defaults: `BuildVars.java` declares Telegram's application ID/hash, and the Gradle project defaults to `org.telegram.messenger`. A code search of this pinned repository found no `gramsrv` references. Therefore, treat it as a generic Android client base and plan to implement the private-server patch ourselves.

## Required identity changes

- Application ID: `com.oprygram.messenger`
- App display name and launcher resources: OpryGram
- Replace Telegram logos, names, store links, deep links, update endpoints, and support contacts.
- Generate OpryGram signing keys outside the repository.
- Configure OpryGram-owned Firebase/push services or explicitly disable unsupported push flows.
- Obtain OpryGram's own API ID/hash where required. Never ship the upstream Telegram values from `BuildVars.java`.

## Private-server connectivity

The pinned gramsrv README states that stock Telegram clients trust Telegram production data centers and RSA keys. A private-server client needs the server-specific endpoint and matching public-key configuration.

Before changing client code, identify the exact implementation points in Java/Kotlin and native tgnet code for:

1. DC address selection and connection routing.
2. RSA public-key fingerprints and key material.
3. Test/development versus production endpoint selection.
4. Login, phone/OTP delivery, session persistence, and account recovery.
5. Updates, media transfer, CDN behavior, and push notifications.

Do not hardcode private keys, OTP secrets, production hosts, or credentials into the APK or Git history.

## Compatibility gate

Build a minimal debug client and connect it only to an isolated private server. Verify registration/login, message send/receive, reconnect, media, groups/channels, multi-device updates, and error handling before implementing extra UI features.

## exteraGram

Use exteraGram initially as a visual/feature reference only. Its repository is GPL-3.0-or-later with additional terms, while the selected Android base's checked-in LICENSE is GPL version 2. Do not copy exteraGram source into this client unless a compatible licensing strategy is established. UI ideas can be independently implemented without copying its code.
