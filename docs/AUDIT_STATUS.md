# FocusGramMoy verified audit status

Snapshot date: `2026-12-21`  
Pinned revisions:
- `backend/gramsrv`: `e5950697966e2e58189eddc689c96f6cf40c8365` (Apache-2.0)
- `android/gramsrv-telegram`: `ac170f3b221f8520573e3edd3965a80512245447` (GPL-2.0)

No feature is marked complete here unless verified in code, scripts, or CI.

## Verified working right now

- [x] GitHub repository & pinned submodules (`gramsrv`, `gramsrv-telegram`).
- [x] License audit of pinned `LICENSE` files (`Apache-2.0` backend, `GPL-2.0` client; `exteraGram` reference-only).
- [x] Debug APK CI builds cleanly (`.github/workflows/android-debug.yml`, runs `50483982537` and `50830089949` — 37m6s, `oprygram-debug-apk` artifact verified).
- [x] App name (`FocusGram`), package ID (`com.focusgram.messenger`), debug suffix (`.debug`), launcher icon sourced from `assets/focusgram-icon.png`.
- [x] Firebase / Google Services disabled in dev builds (`scripts/disable-firebase-dev.py`).
- [x] Deep `BuildVars.java` debranding (`scripts/debrand-client.py`): clears `SAFETYNET_KEY`, `GOOGLE_AUTH_CLIENT_ID`, `HUAWEI_APP_ID`, `PLAYSTORE_APP_URL`, `HUAWEI_STORE_URL`; sets `IS_BILLING_UNAVAILABLE=true`, `SUPPORTS_PASSKEYS=false`, `CHECK_UPDATES=false`; fixes `isBetaApp()` package check to `com.focusgram.messenger.debug`.
- [x] Optional production RSA public key + fingerprint patching in `Handshake.cpp` (`scripts/debrand-client.py`).
- [x] Dev RSA key alignment verified (`Handshake.cpp` matches `gramsrv/deploy/docker/assets/test-server-rsa.pub`).
- [x] Local verification script (`scripts/check-oprygram.sh`) testing shell/Python syntax, catalog integrity, and `debrand-client.py` idempotency + RSA replacement.
- [x] Reusable FocusGram assets imported with provenance (`assets/nft/*.svg`, `assets/stars/*.svg`, `assets/gifts/*.jpg`, `catalog/gifts.json`).
- [x] Release signing helper (`scripts/setup-release-secrets.sh`) and signed release CI workflow (`.github/workflows/android-release.yml`).
- [x] Production reverse-proxy template (`deploy/Caddyfile.example`), verified backup wrapper (`scripts/backup-gramsrv.sh` using `gramsrv-backup backup` + `verify`), and guide (`docs/PRODUCTION_DEPLOY.md`).
- [x] `scripts/apply-admin-patches.py`: rebrands `cmd/telesrv-admin` to FocusGram, adds `OWNER`/`ADMIN` role badge + role presets (`AdminUsersPage.tsx`), adds real bulk gift/NFT endpoint `POST /api/actions/give-gift-all` (gated by `gifts.manage`, dry-run + idempotent per-user delivery through `/v1/gifts/give`, Go unit tests in `givegifts_all_test.go`), and adds `All users (Bulk)` tab in `GiveGiftForm.tsx`.
- [x] `scripts/patch-android-features.py`: bundles `assets/gifts`, `assets/nft`, `assets/stars`, `catalog/gifts.json` into the Android client and adds `NftOrbitView.java` (solar-system rotating ring), `FocusGramCatalog.java`, and `FocusGramFonts.java`.
- [x] `.github/workflows/oprygram-admin-ci.yml`: compiles `cmd/telesrv-admin`, runs Go tests (including `TestGiveGiftAll`), and builds the React/TS frontend (`npm ci && npm run build`).

## Existing upstream backend capabilities (need adaptation & live testing)

`backend/gramsrv` (`e5950697`) already implements:
- Hardened Docker Compose deployment (`deploy/docker/compose.yaml`, Postgres 17, Redis 7).
- Web Admin Console (`cmd/telesrv-admin`, Go + React/Vite/TS) with granular RBAC (`accounts.*`, `channels.*`, `messages.*`, `moderation.review`, `gifts.*`, `stars.read`, `prices.manage`, `premium.manage`, `broadcasts.send`, `usernames.*`, `phones.*`, `dashboard.read`).
- Anti-abuse starting-balance lock (`internal/startinggrant`, HMAC IPv4 + IPv6 `/56`).
- Official gift catalog fetcher (`cmd/giftfetch`), gift/star checks (`cmd/giftcheck`, `cmd/starcheck`), Lottie/TGS rendering (`internal/lottierender`), backup/restore (`cmd/gramsrv-backup`), and update CDN (`internal/updatecdn`).

## Still remaining / requires user infrastructure or native client work

- [ ] VPS, domain, HTTPS deployment of `gramsrv` + generated production RSA key + OTP webhook provider.
- [ ] Release keystore generation and GitHub secrets (`ANDROID_KEYSTORE_*`, `OPRYGRAM_BOOTSTRAP_HOST`, `OPRYGRAM_RSA_*`, `CI_UPLOAD_TOKEN`, optional `RELEASE_BOT_TOKEN`/`RELEASE_CHANNEL_ID`).
- [ ] End-to-end device tests: signup/login, DMs, groups, channels, media, notifications, multi-device sync.
- [ ] FocusGram-owned push notifications (currently disabled for Firebase-free dev builds).
- [ ] Rebranding `cmd/telesrv-admin` UI to FocusGram, splitting OWNER vs ADMIN views, and adding bulk grant (Stars/NFT to all users).
- [ ] Deeper Android UI polish: custom fonts, removing remaining in-app Telegram URLs/strings, integrating `assets/gifts` + WEBP/TGS catalog and NFT solar-system avatar orbit inside `gramsrv-telegram`.
