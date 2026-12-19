# OpryGram architecture (planned)

## Target shape

- **Android app:** native Android client, package/application ID `com.oprygram.messenger`.
- **Backend:** independently operated messaging service. `gramsrv` is the current candidate and must be evaluated against the client protocol before adoption.
- **Operations:** private development deployment first, with separate configuration for test and production environments.

## Important compatibility boundary

A Telegram-derived Android client does not automatically work with a separate MTProto-compatible backend. Server addresses, public keys, API configuration, authentication flows, RPC coverage, media handling, push notifications, and update delivery must be checked and adapted together.

## Security rules

- Never commit bot tokens, API secrets, database passwords, private keys, or signing keystores.
- Do not reuse Telegram production credentials or imply Telegram affiliation.
- Review upstream licenses and branding requirements before copying or modifying source code.
- Treat end-to-end encryption as unimplemented until its design and implementation have been independently reviewed and tested.
