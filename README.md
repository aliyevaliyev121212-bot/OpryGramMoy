# OpryGram

OpryGram is a planned independent Android messenger with its own accounts and self-hosted messaging infrastructure. It is not intended to use Telegram production accounts or Telegram's production servers.

## Project status

**Bootstrap stage.** This repository currently contains project documentation only. There is no buildable APK, completed Android client, or deployed backend yet.

## Planned components

- Android client (`com.oprygram.messenger`)
- Self-hosted backend, evaluating [gramsrv](https://github.com/iamxvbaba/gramsrv)
- Minimalist, familiar messenger interface
- Private chats, groups, channels, and media
- Owner/admin tools
- Stars and collectible-style features, planned for later stages

## Development principles

1. Verify upstream compatibility and licenses before importing code.
2. Keep secrets, signing keys, API credentials, and production endpoints out of Git.
3. Build and test a private development network before public release.
4. Mark features as implemented only after they are tested.

See [Architecture](docs/ARCHITECTURE.md), [Roadmap](docs/ROADMAP.md), and [Getting started](docs/START_HERE.md).
