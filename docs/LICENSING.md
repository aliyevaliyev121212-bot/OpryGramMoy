# FocusGram licensing and upstream notices

FocusGram currently integrates two separately licensed upstream projects as pinned Git submodules.

## Android client: gramsrv-telegram

- Upstream: https://github.com/iamxvbaba/gramsrv-telegram
- License declared by the upstream repository: GNU General Public License, version 2 (GPL-2.0).
- FocusGram's Android client is derived from this codebase. If FocusGram distributes modified client binaries, the distributor must comply with GPL-2.0, including providing the complete corresponding source code under GPL-2.0, retaining required copyright and license notices, and marking modified files appropriately.
- Do not describe the Android client as proprietary or impose additional restrictions inconsistent with GPL-2.0.
- Keep the upstream LICENSE and copyright notices in the checked-out submodule and in any source distribution.

## Backend: gramsrv

- Upstream: https://github.com/iamxvbaba/gramsrv
- License declared by the upstream repository: Apache License 2.0.
- Preserve the Apache-2.0 license text and applicable copyright, attribution, and NOTICE information when redistributing the backend or derivative works.
- Mark modified files as required by the license.

## FocusGram-owned additions

New FocusGram code must have an explicit license before public distribution. Do not assume that the backend's Apache-2.0 license applies to the Android client, or that the Android client's GPL-2.0 automatically applies to independent backend code.

## Bundled design & catalog assets

- `assets/nft/*.svg` and `assets/stars/*.svg`: original editable vector icons reused from the OpryUp/FocusGram design packs (not blockchain NFTs and not Telegram-owned artwork).
- `assets/gifts/*.jpg`: gift preview images sourced from `YUST777/GiftCatalog` (keep attribution and re-verify license terms before commercial distribution).
- `catalog/gifts.json`: internal FocusGram catalog pricing metadata (`internalStars` are internal values, not official Telegram prices).

## Release checklist

Before publishing an APK or server release:

1. Include the complete source for the exact Android client revision used to build the APK, including FocusGram modifications and build scripts needed to produce it.
2. Include the GPL-2.0 license and preserve upstream copyright and attribution notices.
3. Include Apache-2.0 and applicable NOTICE files for any redistributed backend components.
4. Audit bundled third-party libraries, SDKs, assets, fonts, and trademarks separately; the two upstream repository licenses do not automatically cover them.
5. Do not publish a release until the build has completed successfully and the produced artifact has been checked.
