# FocusGram roadmap

## Stage 0: Repository bootstrap

- [x] Create project documentation and repository hygiene files
- [x] Pin gramsrv backend and Android client as Git submodules
- [x] Record upstream revisions and license notes
- [ ] Complete dependency/license review and reproducible build instructions

## Stage 1: Backend evaluation

- [ ] Review pinned gramsrv source, deployment requirements, and protocol coverage
- [ ] Run a private development instance
- [ ] Document the test server endpoint and public-key fingerprint
- [ ] Verify login and basic messaging with a compatible test client

## Stage 2: Android client foundation

- [ ] Set application ID to `com.focusgram.messenger`
- [ ] Replace app name, logos, resources, links, and update configuration
- [ ] Replace Telegram API credentials with FocusGram-owned credentials
- [ ] Replace or disable upstream Firebase/push configuration
- [ ] Patch DC endpoints and server public-key configuration
- [ ] Build and install a debug APK

## Stage 3: Core messaging

- [ ] Registration and login on the FocusGram backend
- [ ] Private chats and message history
- [ ] Groups and channels
- [ ] Media upload and download
- [ ] Notifications and multi-device behavior

## Stage 4: Administration and extras

- [ ] Owner/admin controls with server-side authorization
- [ ] Stars/points economy with auditable transactions
- [ ] Collectibles/NFT-style features after core stability

## Release gate

No public release until authentication, authorization, data handling, abuse controls, backups, license compliance, and upgrade behavior have been tested.
