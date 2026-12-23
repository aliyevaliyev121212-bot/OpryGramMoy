# FocusGram control panels roadmap

This document defines the planned OWNER and ADMIN control surfaces. These are roadmap items, not claims that the features already exist in the current APK.

## Delivery order

1. Establish the independent account and server connection.
2. Add authenticated role and permission checks in the backend.
3. Add the OWNER console for global project operations.
4. Add the ADMIN console for delegated moderation.
5. Add Stars ledger and collectible/NFT-style item support.
6. Connect the Android screens to the backend APIs and add tests.

## Roles

- OWNER: project-wide access, owner-only settings, role assignment, audit history, service status, and emergency controls.
- ADMIN: only explicitly granted moderation and support permissions; cannot grant OWNER or change ownership.
- MODERATOR: scoped moderation actions such as message removal, temporary restrictions, and reports.
- USER: normal messaging and profile capabilities.

All authorization must be enforced by the server. Hiding a button in Android is not access control.

## OWNER console

Planned sections:
- Overview: service health, user and chat totals, recent security events.
- Users: search, inspect account status, suspend/restore accounts, assign permitted roles.
- Moderation: reports, bans, restrictions, appeal review.
- Chats: groups/channels, ownership and moderation settings.
- Economy: Stars configuration, transaction ledger, refunds/adjustments with audit trail.
- Collectibles: catalog, ownership records, transfers and moderation state.
- Server: configuration view, maintenance mode and operational status.
- Audit: immutable record of sensitive owner/admin actions.

## ADMIN console

Planned sections:
- Moderation queue and reports.
- User lookup and scoped restrictions.
- Group/channel moderation.
- Support cases and escalation to OWNER.
- Action history for the current administrator.

ADMIN permissions must be individually scoped and revocable by OWNER.

## Security requirements

- Never trust client-supplied role names or permission flags.
- Enforce authorization on every protected API endpoint.
- Require stronger confirmation for destructive or financial actions.
- Record actor, target, action, timestamp and reason in an audit log.
- Keep secrets and signing keys on the server; never ship them in the APK.
- Stars balances must be backed by a server-side ledger, not a client-editable number.
- Do not describe collectibles as blockchain NFTs unless a real chain integration exists.

## Upstream admin-console discovery

The pinned gramsrv backend already contains a separate web console at `cmd/telesrv-admin`, including:
- Dashboard and service status.
- Account, channel, bot, message and moderation views.
- Admin operator accounts and per-section permissions.
- Audit log.
- Stars ledger, gifts/collectibles, pricing and payment-related screens.
- Server settings and configuration surfaces.

The console authenticates through its own session and enforces permissions on the server. Its frontend also hides inaccessible sections, but the backend remains the security boundary.

This is an upstream telesrv administration console, not yet an FocusGram-branded OWNER/ADMIN panel. It must be reviewed, adapted, configured and tested before being exposed. Keep it on a private management network, use strong unique secrets, and never embed admin credentials in the Android APK.

## Current implementation status

The first Android debug build is still being prepared. No FocusGram-branded control panel has been integrated or verified yet. The pinned backend does, however, provide a substantial existing admin-console foundation, so the next implementation step should adapt and securely deploy that console rather than build a second panel from scratch. The initial APK remains a client/build milestone only.
