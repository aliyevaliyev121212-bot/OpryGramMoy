# FocusGram

FocusGram is a planned independent Android messenger with its own accounts and self-hosted messaging infrastructure. It is not intended to use Telegram production accounts or Telegram's production servers.

## Project status

**Integration bootstrap.** The repository now pins a Go backend candidate and an Android client candidate as Git submodules. The Android client has not yet been fully converted to FocusGram, and there is no verified FocusGram APK or deployed production backend. A Firebase-free local debug configuration script is available; push notifications are disabled in that test setup.

## Source layout

- `backend/gramsrv` — pinned self-hosted MTProto backend candidate.
- `android/gramsrv-telegram` — pinned Android client base candidate.
- `docs/UPSTREAMS.md` — source revisions and license notes.
- `docs/CLIENT_INTEGRATION.md` — required Android identity and server-connection work.
- exteraGram — UI/UX reference only; not copied into the client.

## Clone with source dependencies

```bash
git clone --recurse-submodules https://github.com/aliyevaliyev121212-bot/OpryGramMoy.git
```

If already cloned:

```bash
git submodule update --init --recursive
```

## Planned product

- Android application ID: `com.focusgram.messenger`
- Independent FocusGram accounts and infrastructure
- Minimalist, familiar messenger interface
- Private chats, groups, channels, and media
- Owner/admin tools
- Stars and collectible-style features after core messaging is stable

## Important

The upstream Android client currently contains Telegram-specific app credentials and service configuration. Do not publish it as FocusGram until those are replaced, the client is patched for the private backend, and a debug build has passed end-to-end tests.

See [Architecture](docs/ARCHITECTURE.md), [Client integration](docs/CLIENT_INTEGRATION.md), [Local testing](docs/LOCAL_TESTING.md), [Build notes](docs/BUILD.md), [Upstreams](docs/UPSTREAMS.md), and [Roadmap](docs/ROADMAP.md).
