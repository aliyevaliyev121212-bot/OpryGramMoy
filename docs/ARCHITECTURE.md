# FocusGram architecture (planned)

## Target shape

- **Android app:** native Android client under `android/gramsrv-telegram`, customized to application ID `com.focusgram.messenger`.
- **Backend:** self-hosted Go MTProto service under `backend/gramsrv`.
- **Operations:** private development deployment first, with separate test and production configuration.

Both upstream repositories are pinned as Git submodules. See [UPSTREAMS.md](UPSTREAMS.md) for exact revisions and license notes.

## Compatibility boundary

A Telegram-derived Android client does not automatically work with a separate MTProto-compatible backend. The gramsrv documentation states that stock Telegram clients trust Telegram production data centers and RSA keys, so private-server use requires a client-side endpoint and RSA-key patch.

The client and server must be adapted and tested together for:

- DC address selection and transport
- RSA public-key fingerprints
- API credentials and authentication
- RPC method coverage and updates
- Media upload/download and CDN behavior
- Push notifications and multi-device sessions

## Security rules

- Never commit bot tokens, API secrets, database passwords, private keys, or signing keystores.
- Do not reuse Telegram production credentials or imply Telegram affiliation.
- Replace upstream Telegram Firebase, store, OAuth, update, and support configuration before release.
- Review upstream licenses and branding requirements before copying or modifying source code.
- Treat end-to-end encryption as unimplemented until its design and implementation have been independently reviewed and tested.
