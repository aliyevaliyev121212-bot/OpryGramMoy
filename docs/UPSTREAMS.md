# Upstream source audit

This document records the upstreams selected for evaluation. Revisions are pinned as Git submodules so FocusGram can update them deliberately instead of silently tracking moving branches.

## Backend: gramsrv

- Repository: https://github.com/iamxvbaba/gramsrv
- Selected revision: `e5950697966e2e58189eddc689c96f6cf40c8365`
- Default branch at audit: `main`
- License reported by GitHub: Apache-2.0
- Role: candidate self-hosted MTProto backend.

The upstream README describes a Go MTProto server and says stock Telegram clients need a small endpoint and RSA-key patch because they trust Telegram production data centers and keys. Backend/client compatibility must be verified against the exact pinned revision before production use.

## Android client: gramsrv-telegram

- Repository: https://github.com/iamxvbaba/gramsrv-telegram
- Selected revision: `ac170f3b221f8520573e3edd3965a80512245447`
- Default branch at audit: `master`
- License reported by GitHub: GPL-2.0; inspect the checked-in LICENSE before distribution.
- Role: candidate Android client base.

The checked-in `BuildVars.java` currently contains Telegram's public application ID/hash and Telegram store/auth identifiers. FocusGram must not ship with those settings. Obtain and configure its own API credentials and replace all branding, package IDs, Firebase/push configuration, signing material, and store links as applicable.

## Feature reference: exteraGram

- Repository: https://github.com/exteraSquad/exteraGram
- Audited revision: `b4d852f48f2734a0bee1a74a0939be621612262a`
- License: GPL-3.0-or-later, with additional terms about attribution and name/logo use.
- Role: reference only for selected UI/UX ideas. It is not added as a submodule because its repository is very large and it is not the chosen network/client base.

Do not copy exteraGram code into the GPL-2.0 client until license compatibility and the exact upstream license texts have been reviewed.

## Clone

Use:

```bash
git clone --recurse-submodules https://github.com/aliyevaliyev121212-bot/FocusGramMoy.git
```

To initialize submodules after a normal clone:

```bash
git submodule update --init --recursive
```

## Audit limits

This is a source-selection snapshot, not a security audit or proof of client/server compatibility. Recheck upstream revisions, licenses, dependencies, API behavior, and build requirements before every release.
