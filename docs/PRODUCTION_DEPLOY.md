# Production deployment guide (FocusGram / gramsrv)

This guide uses the real deployment files in the pinned `backend/gramsrv` revision (`e5950697`).

## What you need before starting

1. A Linux VPS (Ubuntu 22.04/24.04 recommended, Docker + Docker Compose v2).
2. A domain pointing to the VPS IP (for HTTPS web links and private admin access).
3. Open firewall ports:
   - `2398/tcp` — MTProto listener for Android clients (raw TCP, not HTTP)
   - `443/tcp` & `80/tcp` — Caddy HTTPS proxy
   - `12399/udp`, `12400/udp`, `12500-12999/udp` — optional SFU/TURN for calls
   - Keep `5432`, `6399`/`16379`, `2599`, `2600` bound to `127.0.0.1` only!

## 1. Configure gramsrv

```bash
git clone --recurse-submodules https://github.com/aliyevaliyev121212-bot/FocusGramMoy.git
cd FocusGramMoy/backend/gramsrv
cp deploy/docker/.env.example deploy/docker/.env
chmod 600 deploy/docker/.env
```

Set in `deploy/docker/.env`:
- `POSTGRES_PASSWORD`, `TELESRV_REDIS_PASSWORD` (strong random values)
- `TELESRV_ADMIN_API_TOKEN`, `TELESRV_ADMIN_UI_PASSWORD`, `TELESRV_ADMIN_SESSION_KEY`, `TELESRV_TURN_SECRET`, `TELESRV_OTP_WEBHOOK_SECRET`
- `TELESRV_RSA_IDENTITY_MODE=generated` (never use `test` in production!)
- `TELESRV_ADVERTISE_IP=<VPS public IPv4>`
- `TELESRV_PUBLIC_BASE_URL=https://focusgram.example.com`
- `TELESRV_PUBLIC_WEB_BASE_URL=https://focusgram.example.com`
- `TELESRV_ALLOW_INSECURE_DEVELOPMENT_AUTH=false`
- `TELESRV_PHONE_CODE_DELIVERY_PROVIDER=webhook` + `TELESRV_OTP_WEBHOOK_URL`
- `TELESRV_TRUSTED_PROXY_CIDRS=127.0.0.1/32`

Start the stack from `backend/gramsrv`:

```bash
docker compose -f deploy/docker/compose.yaml --env-file deploy/docker/.env up -d
```

## 2. Reverse proxy (HTTPS + private admin console)

Adapt [deploy/Caddyfile.example](../deploy/Caddyfile.example) to your domain. Keep `admin.focusgram.example.com` restricted to VPN/private IPs only.

## 3. Connect the Android release build to your server

Extract the generated server's public RSA key (PKCS#1 PEM) and 64-bit hex fingerprint (`0x...`), then configure GitHub secrets/vars for `.github/workflows/android-release.yml`:

```bash
bash scripts/setup-release-secrets.sh https://focusgram.example.com
gh variable set OPRYGRAM_BOOTSTRAP_HOST --body "<VPS_IP_OR_DNS>"
gh variable set OPRYGRAM_BOOTSTRAP_PORT --body "2398"
gh variable set OPRYGRAM_RSA_FINGERPRINT --body "0x..."
gh secret set OPRYGRAM_RSA_PUBKEY_PEM < server_rsa.pub
```

Optional Telegram release channel publishing:

```bash
gh secret set RELEASE_BOT_TOKEN
gh secret set RELEASE_CHANNEL_ID
```

## 4. Automated backups

Schedule [scripts/backup-gramsrv.sh](../scripts/backup-gramsrv.sh) via cron/systemd timer (runs `gramsrv-backup backup` + `verify` + retention pruning):

```cron
0 3 * * * /opt/FocusGramMoy/scripts/backup-gramsrv.sh /srv/backups/oprygram 14 >> /var/log/oprygram-backup.log 2>&1
```

Backups contain `.env` and RSA keys — always encrypt off-host copies.
