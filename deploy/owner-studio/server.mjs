import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  executeActions,
  getPublicAiConfig,
  handleAssistantMessage,
  updateAiConfig,
} from './assistant.mjs';
import {
  ALL_PERMISSIONS,
  PERMISSION_LABELS,
  buildAdminLinks,
  findAdminById,
  findAdminByRecordId,
  findAdminByToken,
  findAdminByUsername,
  getAudit,
  getBotsConfig,
  getDrops,
  getLevelConfig,
  getLevels,
  isAdminExpired,
  loadStore,
  sanitizeAdmin,
  setAdminActive,
  updateBotsConfig,
  updateLevelConfig,
} from './store.mjs';
import { callUpstream, callUpstreamMultipart, cmdId } from './upstream.mjs';
import {
  execBroadcast,
  execBulkToggleGiftDrops,
  execCreateSupplyDrop,
  execDeleteGiftPack,
  execEnableStockGifts,
  execGetGiftCollectibles,
  execGiftCatalog,
  execGiveGift,
  execGrantAdmin,
  execGrantPremium,
  execGrantStars,
  execImportGiftPack,
  execMassGiftDrop,
  execMintUsername,
  execPublishBlackCollectibles,
  execResetToStockGifts,
  execRevokeAdmin,
  execRevokeSessions,
  execSetFrozen,
  execSetPhone,
  execSetProfile,
  execSetUsername,
  execSetVerified,
  execStats,
  execToggleGiftDrop,
  execUploadAndImportLocalPack,
  execUploadGiftPack,
  execUsers,
  listAdmins,
  listLocalGiftPacks,
  listTelegramGiftTemplates,
  resetAdminQuota,
} from './actions.mjs';
import { deliverOtpViaAuthBot, getBotsRuntimeStatus, notifyOwnerBot, notifyUserViaBankBot, restartBots } from './bots.mjs';
import {
  adjustWalletBalance,
  approveWithdrawal,
  authCasinoUser,
  confirmDeposit,
  createGiftDeposit,
  createPromo,
  getBankAdminOverview,
  getBankStatusPublic,
  getCasinoUserState,
  loadBank,
  recordGameEvent,
  rejectDeposit,
  rejectWithdrawal,
  requestWithdrawal,
  syncGiftCatalogFromServer,
  transferBridgeToCasino,
  updateBankConfig,
} from './opryup-bridge.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = process.env.MINIAPP_PUBLIC_DIR || path.join(__dirname, 'public');

const PORT = Number(process.env.MINIAPP_PORT || 2700);
const BIND = process.env.MINIAPP_BIND || '0.0.0.0';
const OWNER_PASSWORD = process.env.TELESRV_ADMIN_UI_PASSWORD || process.env.OWNER_PASSWORD || '';
const SESSION_SECRET = process.env.MINIAPP_SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const SESSION_COOKIE = 'oprygram_miniapp_sess';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

loadStore();
loadBank();

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function signSession(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifySession(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  if (sig.length !== expected.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    const data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!data || Date.now() > data.exp) return null;
    return data;
  } catch {
    return null;
  }
}

function verifyInitDataWithToken(initData, botToken) {
  if (!botToken || !initData) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');
  const checkString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secretKey).update(checkString).digest('hex');
  if (computed.length !== hash.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(hash))) return null;
  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || Math.abs(Date.now() / 1000 - authDate) > 86400) return null;
  try {
    const user = JSON.parse(params.get('user') || 'null');
    return user && user.id ? user : null;
  } catch {
    return null;
  }
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function readRawBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function readJson(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > maxBytes) reject(new Error('Body too large'));
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

function getSessionContext(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  const sess = verifySession(cookies[SESSION_COOKIE]);
  if (!sess) return null;
  if (sess.role === 'owner') {
    return { role: 'owner', actor: sess.actor || 'owner', level: null, admin: null };
  }
  if (sess.role === 'admin' && sess.adminId) {
    const adm = findAdminByRecordId(sess.adminId);
    if (!adm || !adm.active || isAdminExpired(adm)) return null;
    return {
      role: 'admin',
      actor: sess.actor || (adm.username ? `@${adm.username}` : `admin:${adm.id}`),
      adminId: adm.id,
      userId: adm.user_id,
      level: adm.level,
      admin: adm,
    };
  }
  return null;
}

function requireAuth(req, res) {
  const ctx = getSessionContext(req);
  if (!ctx) {
    sendJson(res, 401, { error: 'Требуется вход' });
    return null;
  }
  return ctx;
}

function requireOwner(req, res) {
  const ctx = requireAuth(req, res);
  if (!ctx) return null;
  if (ctx.role !== 'owner') {
    sendJson(res, 403, { error: '⛔ Доступно только владельцу (Owner)' });
    return null;
  }
  return ctx;
}

function buildSessionPayload(ctx) {
  if (!ctx) return { authenticated: false, role: null };
  if (ctx.role === 'owner') {
    return {
      authenticated: true,
      role: 'owner',
      actor: ctx.actor,
      level: null,
      permissions: ALL_PERMISSIONS,
      owner: true,
    };
  }
  const s = sanitizeAdmin(ctx.admin, false);
  return {
    authenticated: true,
    role: 'admin',
    actor: ctx.actor,
    level: s.level,
    level_name: s.level_name,
    level_badge: s.level_badge,
    permissions: s.permissions,
    max_premium_months: s.max_premium_months,
    quota: {
      used: s.stars_used_today,
      limit: s.stars_limit_today,
      remaining: s.stars_remaining_today,
      day: s.stars_day,
    },
    expires_at: s.expires_at,
    owner: false,
  };
}

function requestOrigin(req) {
  const proto = req.headers['x-forwarded-proto'] || 'http';
  const host = req.headers['x-forwarded-host'] || req.headers.host || `127.0.0.1:${PORT}`;
  return `${proto}://${host}`;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.json': 'application/json; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const p = url.pathname;

    // CORS preflight for OpryUp Casino Bridge (e.g. https://vocal-longma-7f1a6b.netlify.app/)
    const isOpryUpPublic = p.startsWith('/opryup/api/');
    const corsHeaders = isOpryUpPublic ? {
      'access-control-allow-origin': req.headers.origin || '*',
      'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      'access-control-allow-headers': 'content-type, authorization',
      'vary': 'Origin',
    } : {};
    if (isOpryUpPublic && req.method === 'OPTIONS') {
      res.writeHead(204, corsHeaders);
      return res.end();
    }

    if (p === '/health' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        service: 'oprygram-admin-miniapp',
        bots: getBotsRuntimeStatus(),
        opryup: getBankStatusPublic(),
      });
    }

    // ===== Internal OTP Webhook from telesrv (one-time per-number login codes) =====
    if (p === '/internal/otp-webhook' && req.method === 'POST') {
      const rawBuf = await readRawBody(req);
      const secret = String(process.env.TELESRV_OTP_WEBHOOK_SECRET || '');
      if (secret) {
        const ts = String(req.headers['x-telesrv-timestamp'] || '');
        const sig = String(req.headers['x-telesrv-signature'] || '');
        const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(`${ts}.${rawBuf.toString('utf8')}`).digest('hex');
        const sigOk = sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
        if (!ts || !sigOk) {
          return sendJson(res, 401, { accepted: false, error_code: 'INVALID_SIGNATURE', retryable: false });
        }
      }
      let body = {};
      try { body = JSON.parse(rawBuf.toString('utf8') || '{}'); } catch {
        return sendJson(res, 400, { accepted: false, error_code: 'INVALID_JSON', retryable: false });
      }
      const out = await deliverOtpViaAuthBot({
        phone: body.recipient || body.phone || body.phone_number || '',
        code: body.code || '',
        expiresIn: body.expires_in || 300,
        purpose: body.purpose || 'login',
      });
      if (out.ok) {
        return sendJson(res, 200, {
          accepted: true,
          message_id: out.messageId || String(body.delivery_id || 'ok'),
        });
      }
      return sendJson(res, 200, {
        accepted: false,
        error_code: out.errorCode || 'DELIVERY_FAILED',
        retryable: Boolean(out.retryable),
      });
    }

    // ===== Public OpryUp Casino <-> FocusGram (@FocusBank) Bridge API =====
    if (p === '/opryup/api/status' && req.method === 'GET') {
      return sendJson(res, 200, getBankStatusPublic(), corsHeaders);
    }
    if (p === '/opryup/api/auth' && req.method === 'POST') {
      const b = await readJson(req);
      const out = await authCasinoUser(b.target ?? b.username ?? b.user_id);
      return sendJson(res, 200, out, corsHeaders);
    }
    if (p === '/opryup/api/me' && req.method === 'GET') {
      const uid = url.searchParams.get('user_id') || '';
      if (!uid) return sendJson(res, 400, { error: 'user_id required' }, corsHeaders);
      return sendJson(res, 200, getCasinoUserState(uid), corsHeaders);
    }
    if (p === '/opryup/api/catalog' && req.method === 'GET') {
      let ov = getBankAdminOverview();
      if (!ov.giftMap.length) {
        try { await syncGiftCatalogFromServer('auto'); ov = getBankAdminOverview(); } catch {}
      }
      return sendJson(res, 200, { ok: true, bank: getBankStatusPublic(), gifts: ov.giftMap }, corsHeaders);
    }
    if (p === '/opryup/api/deposit/gift' && req.method === 'POST') {
      const b = await readJson(req);
      const out = await createGiftDeposit({ target: b.target ?? b.user_id ?? b.username, gift_ref: b.gift_ref ?? b.gift_id ?? b.slug, amount_stars: b.amount_stars, mode: 'gift', note: b.note });
      await notifyOwnerBot(`📥 Новый депозит в @FocusBank!\n👤 ${out.deposit.username ? '@' + out.deposit.username : '#' + out.deposit.user_id}\n🎁 ${out.deposit.gift_title} (${out.deposit.stars_value} ⭐)\n🔑 ${out.deposit.code}`, {
        inline_keyboard: [[{ text: '✅ +⭐', callback_data: `op_dep_ok:${out.deposit.id}:stars` }, { text: '🎁 В инвентарь', callback_data: `op_dep_ok:${out.deposit.id}:gift` }, { text: '❌', callback_data: `op_dep_no:${out.deposit.id}` }]],
      });
      return sendJson(res, 200, out, corsHeaders);
    }
    if (p === '/opryup/api/deposit/stars' && req.method === 'POST') {
      const b = await readJson(req);
      const out = await createGiftDeposit({ target: b.target ?? b.user_id ?? b.username, amount_stars: b.amount_stars ?? b.amount, mode: 'stars', note: b.note });
      await notifyOwnerBot(`📥 Новый депозит ⭐ в @FocusBank!\n👤 ${out.deposit.username ? '@' + out.deposit.username : '#' + out.deposit.user_id}\n⭐ ${out.deposit.stars_value}\n🔑 ${out.deposit.code}`, {
        inline_keyboard: [[{ text: '✅ +⭐', callback_data: `op_dep_ok:${out.deposit.id}:stars` }, { text: '❌', callback_data: `op_dep_no:${out.deposit.id}` }]],
      });
      return sendJson(res, 200, out, corsHeaders);
    }
    if (p === '/opryup/api/withdraw/gift' && req.method === 'POST') {
      const b = await readJson(req);
      const out = await requestWithdrawal({ target: b.target ?? b.user_id ?? b.username, mode: 'gift', gift_ref: b.gift_ref ?? b.gift_id ?? b.slug, inv_uid: b.inv_uid || '', amount_stars: b.amount_stars, upgrade: Boolean(b.upgrade), deduct_wallet: b.deduct_wallet !== false });
      if (!out.delivered) {
        await notifyOwnerBot(`📤 Вывод подарка ${out.withdrawal.id}\n👤 #${out.withdrawal.user_id}\n🎁 ${out.withdrawal.gift_title}`, {
          inline_keyboard: [[{ text: '✅ Одобрить', callback_data: `op_wdr_ok:${out.withdrawal.id}` }, { text: '❌ Отклонить', callback_data: `op_wdr_no:${out.withdrawal.id}` }]],
        });
      }
      return sendJson(res, 200, out, corsHeaders);
    }
    if (p === '/opryup/api/withdraw/stars' && req.method === 'POST') {
      const b = await readJson(req);
      const out = await requestWithdrawal({ target: b.target ?? b.user_id ?? b.username, mode: 'stars', amount_stars: b.amount_stars ?? b.amount, deduct_wallet: b.deduct_wallet !== false });
      if (!out.delivered) {
        await notifyOwnerBot(`📤 Вывод ${out.withdrawal.net_stars} ⭐ (${out.withdrawal.id})\n👤 #${out.withdrawal.user_id}`, {
          inline_keyboard: [[{ text: '✅ Одобрить', callback_data: `op_wdr_ok:${out.withdrawal.id}` }, { text: '❌ Отклонить', callback_data: `op_wdr_no:${out.withdrawal.id}` }]],
        });
      }
      return sendJson(res, 200, out, corsHeaders);
    }
    if (p === '/opryup/api/game/sync' && req.method === 'POST') {
      const b = await readJson(req);
      return sendJson(res, 200, recordGameEvent(b), corsHeaders);
    }
    if (p === '/opryup/api/transfer-to-casino' && req.method === 'POST') {
      const b = await readJson(req);
      return sendJson(res, 200, transferBridgeToCasino(b.user_id, b.amount_stars ?? null), corsHeaders);
    }

    // Public tariff / level info (used on shop screen & login preview)
    if (p === '/miniapp/api/levels' && req.method === 'GET') {
      return sendJson(res, 200, {
        levels: getLevels(),
        permissionLabels: PERMISSION_LABELS,
        allPermissions: ALL_PERMISSIONS,
        adminBotUsername: getBotsConfig(true).adminBot.username || '',
      });
    }

    // Auth endpoints
    if (p === '/miniapp/api/login' && req.method === 'POST') {
      const b = await readJson(req);
      let sessPayload = null;
      let ctx = null;

      if (b.token) {
        const adm = findAdminByToken(String(b.token).trim());
        if (!adm || !adm.active || isAdminExpired(adm)) {
          return sendJson(res, 401, { error: 'Недействительный или просроченный токен админки' });
        }
        const actor = adm.username ? `@${adm.username}` : `admin:${adm.id}`;
        sessPayload = { role: 'admin', adminId: adm.id, actor, exp: Date.now() + SESSION_TTL_MS };
        ctx = { role: 'admin', actor, adminId: adm.id, level: adm.level, admin: adm };
      } else if (b.initData) {
        const botsCfg = getBotsConfig(false);
        const ownerUser = verifyInitDataWithToken(String(b.initData), botsCfg.ownerBot.token);
        if (ownerUser && (!botsCfg.ownerBot.ownerUserId || String(ownerUser.id) === String(botsCfg.ownerBot.ownerUserId))) {
          const actor = ownerUser.username ? `@${ownerUser.username}` : `tg:${ownerUser.id}`;
          sessPayload = { role: 'owner', actor, exp: Date.now() + SESSION_TTL_MS };
          ctx = { role: 'owner', actor, level: null, admin: null };
        } else {
          const adminUser = verifyInitDataWithToken(String(b.initData), botsCfg.adminBot.token);
          if (adminUser) {
            const adm = findAdminById(adminUser.id) || (adminUser.username ? findAdminByUsername(adminUser.username) : null);
            if (adm && adm.active && !isAdminExpired(adm)) {
              const actor = adminUser.username ? `@${adminUser.username}` : `tg:${adminUser.id}`;
              sessPayload = { role: 'admin', adminId: adm.id, actor, exp: Date.now() + SESSION_TTL_MS };
              ctx = { role: 'admin', actor, adminId: adm.id, level: adm.level, admin: adm };
            }
          }
        }
        if (!sessPayload) return sendJson(res, 401, { error: 'Нет доступа по initData' });
      } else {
        const pw = String(b.password || '');
        if (!OWNER_PASSWORD) return sendJson(res, 500, { error: 'OWNER_PASSWORD не настроен' });
        const a = Buffer.from(pw);
        const c = Buffer.from(OWNER_PASSWORD);
        if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) {
          return sendJson(res, 401, { error: 'Неверный пароль владельца' });
        }
        sessPayload = { role: 'owner', actor: 'owner', exp: Date.now() + SESSION_TTL_MS };
        ctx = { role: 'owner', actor: 'owner', level: null, admin: null };
      }

      const token = signSession(sessPayload);
      return sendJson(res, 200, { ok: true, ...buildSessionPayload(ctx) }, {
        'set-cookie': `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_TTL_MS / 1000}; HttpOnly; SameSite=Lax`,
      });
    }

    if (p === '/miniapp/api/logout' && req.method === 'POST') {
      return sendJson(res, 200, { ok: true }, {
        'set-cookie': `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`,
      });
    }

    if (p === '/miniapp/api/session' && req.method === 'GET') {
      const ctx = getSessionContext(req);
      return sendJson(res, 200, {
        ...buildSessionPayload(ctx),
        botsStatus: ctx?.role === 'owner' ? getBotsRuntimeStatus() : undefined,
      });
    }

    // ===== Shared RBAC routes =====
    if (p === '/miniapp/api/dashboard' && req.method === 'GET') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      return sendJson(res, 200, await execStats(ctx));
    }

    if (p === '/miniapp/api/accounts' && req.method === 'GET') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const q = url.searchParams.get('q') || '';
      return sendJson(res, 200, await execUsers(ctx, q, 50));
    }

    if (p === '/miniapp/api/gifts' && req.method === 'GET') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      return sendJson(res, 200, await execGiftCatalog(ctx));
    }

    const giftColMatch = p.match(/^\/miniapp\/api\/gifts\/(\d+)\/collectibles$/);
    if (giftColMatch && req.method === 'GET') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      return sendJson(res, 200, await execGetGiftCollectibles(ctx, giftColMatch[1]));
    }

    if (p === '/miniapp/api/grant-stars' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      const out = await execGrantStars(ctx, { target: b.target ?? b.user_id, amount: b.amount, reason: b.reason });
      return sendJson(res, 200, out);
    }

    if (p === '/miniapp/api/grant-premium' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execGrantPremium(ctx, { target: b.target ?? b.user_id, months: b.months, reason: b.reason }));
    }

    if (p === '/miniapp/api/give-gift' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execGiveGift(ctx, {
        target: b.target ?? b.user_id,
        gift_id: b.gift_id,
        message: b.message,
        hide_name: b.hide_name,
        upgrade: b.upgrade,
        model_attribute_id: b.model_attribute_id || '0',
        pattern_attribute_id: b.pattern_attribute_id || '0',
        backdrop_attribute_id: b.backdrop_attribute_id || '0',
        reason: b.reason,
      }));
    }

    if (p === '/miniapp/api/set-verified' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execSetVerified(ctx, { target: b.target ?? b.user_id, verified: b.verified, reason: b.reason }));
    }

    if (p === '/miniapp/api/set-profile' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execSetProfile(ctx, { target: b.target ?? b.user_id, first_name: b.first_name, last_name: b.last_name, reason: b.reason }));
    }

    if (p === '/miniapp/api/set-frozen' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execSetFrozen(ctx, { target: b.target ?? b.user_id, frozen: b.frozen, reason: b.reason }));
    }

    if (p === '/miniapp/api/mint-username' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execMintUsername(ctx, { username: b.username, target: b.target ?? b.owner_user_id, reason: b.reason }));
    }

    if (p === '/miniapp/api/revoke-sessions' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execRevokeSessions(ctx, { target: b.target ?? b.user_id, reason: b.reason }));
    }

    if (p === '/miniapp/api/broadcast' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execBroadcast(ctx, { message: b.message, target_mode: b.target_mode, user_ids: b.user_ids, reason: b.reason }));
    }

    // ===== Owner-only routes =====
    if (p === '/miniapp/api/set-phone' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execSetPhone(ctx, { target: b.target ?? b.user_id, phone: b.phone, reason: b.reason }));
    }

    if (p === '/miniapp/api/set-username' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execSetUsername(ctx, { target: b.target ?? b.user_id, username: b.username, reason: b.reason }));
    }

    if (p === '/miniapp/api/admins' && req.method === 'GET') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const origin = requestOrigin(req);
      const list = listAdmins(true).map((a) => ({ ...a, links: buildAdminLinks(a, origin) }));
      return sendJson(res, 200, { admins: list });
    }

    if (p === '/miniapp/api/admins' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      const out = await execGrantAdmin(ctx, {
        target: b.target ?? b.username ?? b.user_id,
        level: Number(b.level || 1),
        days: Number(b.days || 0),
        note: b.note || '',
        regenerateToken: Boolean(b.regenerateToken),
        baseOrigin: requestOrigin(req),
      });
      return sendJson(res, 200, out);
    }

    const admMatch = p.match(/^\/miniapp\/api\/admins\/([^/]+)(?:\/(reset-quota|regen-token|toggle))?$/);
    if (admMatch) {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const [, id, sub] = admMatch;
      if (req.method === 'DELETE' && !sub) {
        return sendJson(res, 200, await execRevokeAdmin(ctx, id));
      }
      if (req.method === 'POST' && sub === 'reset-quota') {
        const adm = resetAdminQuota(id);
        if (!adm) return sendJson(res, 404, { error: 'Админ не найден' });
        return sendJson(res, 200, { ok: true, admin: sanitizeAdmin(adm, true) });
      }
      if (req.method === 'POST' && sub === 'regen-token') {
        const adm = findAdminByRecordId(id);
        if (!adm) return sendJson(res, 404, { error: 'Админ не найден' });
        const out = await execGrantAdmin(ctx, {
          target: adm.user_id || adm.username,
          level: adm.level,
          days: adm.expires_at ? Math.max(1, Math.ceil((new Date(adm.expires_at) - Date.now()) / 86400000)) : 0,
          note: adm.note,
          regenerateToken: true,
          baseOrigin: requestOrigin(req),
        });
        return sendJson(res, 200, out);
      }
      if (req.method === 'POST' && sub === 'toggle') {
        const b = await readJson(req);
        const adm = setAdminActive(id, Boolean(b.active));
        if (!adm) return sendJson(res, 404, { error: 'Админ не найден' });
        return sendJson(res, 200, { ok: true, admin: sanitizeAdmin(adm, true) });
      }
    }

    const lvlMatch = p.match(/^\/miniapp\/api\/levels\/([1-4])$/);
    if (lvlMatch && req.method === 'PATCH') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      const updated = updateLevelConfig(lvlMatch[1], b);
      return sendJson(res, 200, { ok: true, level: updated, levels: getLevels() });
    }

    // Gift drops & Gift Packs
    if (p === '/miniapp/api/gift-drop/toggle' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execToggleGiftDrop(ctx, { gift_id: b.gift_id, enabled: b.enabled, reason: b.reason }));
    }

    if (p === '/miniapp/api/gift-drop/bulk-toggle' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execBulkToggleGiftDrops(ctx, { gift_ids: b.gift_ids || [], enabled: Boolean(b.enabled), reason: b.reason }));
    }

    if (p === '/miniapp/api/gift-drop/enable-stock' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execEnableStockGifts(ctx, b.reason || 'Enable stock Telegram gifts'));
    }

    if (p === '/miniapp/api/gift-drop/reset-to-stock' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execResetToStockGifts(ctx, b.reason || 'Удалить все подарки и добавить настоящие стоковые'));
    }

    if (p === '/miniapp/api/gift-drop/mass' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execMassGiftDrop(ctx, {
        gift_id: b.gift_id,
        target_mode: b.target_mode || 'selected',
        user_ids: b.user_ids || '',
        message: b.message || '',
        hide_name: Boolean(b.hide_name),
        upgrade: Boolean(b.upgrade),
        reason: b.reason,
      }));
    }

    if (p === '/miniapp/api/gift-packs' && req.method === 'GET') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const r = await callUpstream('GET', '/api/gift-packs');
      return sendJson(res, r.status, r.data);
    }

    if (p === '/miniapp/api/gift-packs/local' && req.method === 'GET') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      return sendJson(res, 200, { packs: listLocalGiftPacks() });
    }

    if (p === '/miniapp/api/telegram-templates' && req.method === 'GET') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      return sendJson(res, 200, { templates: listTelegramGiftTemplates() });
    }

    if (p === '/miniapp/api/gift-packs/upload' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req, 35 * 1024 * 1024);
      if (!b.fileBase64) return sendJson(res, 400, { error: 'Выберите .zip файл пакета подарков' });
      const buf = Buffer.from(String(b.fileBase64).replace(/^data:[^;]+;base64,/, ''), 'base64');
      return sendJson(res, 200, await execUploadGiftPack(ctx, { buffer: buf, fileName: b.fileName || 'pack.zip', reason: b.reason }));
    }

    if (p === '/miniapp/api/gift-packs/upload-local' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execUploadAndImportLocalPack(ctx, { fileName: b.fileName, autoImport: b.autoImport !== false, reason: b.reason }));
    }

    if (p === '/miniapp/api/gift-packs/import' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execImportGiftPack(ctx, { pack_id: b.pack_id, titles: b.titles, reason: b.reason }));
    }

    if (p === '/miniapp/api/gift-packs/delete' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await execDeleteGiftPack(ctx, { pack_id: b.pack_id, reason: b.reason }));
    }

    if (p === '/miniapp/api/gift-drop/create' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req, 15 * 1024 * 1024);
      const srcGid = Number(b.source_gift_id || 0);
      if (!b.title) {
        return sendJson(res, 400, { error: 'Укажите название подарка (например: Plush Pepe или Black Plush Pepe)' });
      }
      const buf = b.fileBase64 ? Buffer.from(String(b.fileBase64).replace(/^data:[^;]+;base64,/, ''), 'base64') : null;
      return sendJson(res, 200, await execCreateSupplyDrop(ctx, {
        title: b.title,
        stars: Number(b.stars || 50),
        convert_stars: Number(b.convert_stars || Math.floor(Number(b.stars || 50) * 0.8)),
        supply: Number(b.supply ?? b.availability_total ?? 0),
        per_user_limit: Number(b.per_user_limit || 0),
        upgrade_stars: Number(b.upgrade_stars || 0),
        add_black_models: Boolean(b.add_black_models),
        enabled: b.enabled !== false,
        source_gift_id: srcGid,
        template_slug: String(b.template_slug || ''),
        fileBuffer: buf,
        fileName: String(b.fileName || 'gift.tgs'),
        reason: b.reason || 'Owner supply gift drop',
      }));
    }

    if (p === '/miniapp/api/gift-drop/publish-collectibles' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req, 15 * 1024 * 1024);
      const buf = b.fileBase64 ? Buffer.from(String(b.fileBase64).replace(/^data:[^;]+;base64,/, ''), 'base64') : null;
      const models = typeof b.models === 'string'
        ? b.models.split(/[,\n]+/).map((s) => s.trim()).filter(Boolean)
        : (Array.isArray(b.models) ? b.models : undefined);
      return sendJson(res, 200, await execPublishBlackCollectibles(ctx, {
        gift_id: b.gift_id,
        upgrade_stars: Number(b.upgrade_stars || 25),
        supply_total: Number(b.supply_total || 1000),
        slug_prefix: b.slug_prefix || '',
        model_names: models,
        fileBuffer: buf,
        fileName: String(b.fileName || 'model.tgs'),
        reason: b.reason || 'Owner publish unique models',
      }));
    }

    if (p === '/miniapp/api/drops' && req.method === 'GET') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      return sendJson(res, 200, { drops: getDrops(50) });
    }

    // Bots management & auto-creation inside FocusGram
    if (p === '/miniapp/api/bots' && req.method === 'GET') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      return sendJson(res, 200, { config: getBotsConfig(true), runtime: getBotsRuntimeStatus() });
    }

    if (p === '/miniapp/api/bots' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      const saved = updateBotsConfig(b);
      restartBots();
      return sendJson(res, 200, { ok: true, config: saved, runtime: getBotsRuntimeStatus() });
    }

    if (p === '/miniapp/api/bots/restart' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      restartBots();
      return sendJson(res, 200, { ok: true, runtime: getBotsRuntimeStatus() });
    }

    if (p === '/miniapp/api/bots/create' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      const role = b.role === 'owner' ? 'owner' : b.role === 'bank' ? 'bank' : b.role === 'auth' ? 'auth' : 'admin';
      const ownerUserId = Number(b.owner_user_id || getBotsConfig(false).ownerBot.ownerUserId || 0);
      const defaultName = role === 'owner' ? 'FocusGram Owner Bot' : role === 'bank' ? 'FocusBank Gifts & OpryUp' : role === 'auth' ? 'FocusGram' : 'FocusGram Admin Bot';
      const defaultUser = role === 'owner' ? 'focusownerbot' : role === 'bank' ? 'FocusBankBot' : role === 'auth' ? 'FocusGramAuthBot' : 'focusadminbot';
      const name = String(b.name || defaultName).trim();
      const username = String(b.username || defaultUser).replace(/^@/, '').trim();
      if (!ownerUserId) return sendJson(res, 400, { error: 'Укажите User ID владельца (например, ваш ID в FocusGram)' });
      const r = await callUpstream('POST', '/api/actions/create-bot', {
        command_id: cmdId('bot'),
        reason: `Create ${role} bot via Owner Mini App`,
        confirm: true,
        owner_user_id: ownerUserId,
        name,
        username,
      });
      if (!r.ok) return sendJson(res, r.status, r.data);
      const token = r.data?.details?.token || r.data?.token || '';
      if (token) {
        if (role === 'owner') {
          updateBotsConfig({ ownerBot: { token, username, ownerUserId: String(ownerUserId), enabled: true } });
        } else if (role === 'bank') {
          updateBotsConfig({ bankBot: { token, username, enabled: true } });
        } else if (role === 'auth') {
          updateBotsConfig({ authBot: { token, username, apiBase: getBotsConfig(false).botApiBase, enabled: true } });
        } else {
          updateBotsConfig({ adminBot: { token, username, enabled: true } });
        }
        restartBots();
      }
      return sendJson(res, 200, { ok: true, role, username, tokenCreated: Boolean(token), raw: r.data, config: getBotsConfig(true), runtime: getBotsRuntimeStatus() });
    }

    if (p === '/miniapp/api/audit' && req.method === 'GET') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      return sendJson(res, 200, { audit: getAudit(100) });
    }

    // ===== AI Assistant =====
    if (p === '/miniapp/api/ai-config' && req.method === 'GET') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      return sendJson(res, 200, getPublicAiConfig());
    }
    if (p === '/miniapp/api/ai-config' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, { ok: true, config: updateAiConfig(b) });
    }
    if (p === '/miniapp/api/ai-assistant' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await handleAssistantMessage(ctx, b, requestOrigin(req)));
    }
    if (p === '/miniapp/api/ai-execute' && req.method === 'POST') {
      const ctx = requireAuth(req, res); if (!ctx) return;
      const b = await readJson(req);
      const results = await executeActions(ctx, Array.isArray(b.actions) ? b.actions : [], requestOrigin(req));
      return sendJson(res, 200, { ok: true, results });
    }

    // ===== Owner OpryUp Casino & @FocusBank Management =====
    if (p === '/miniapp/api/opryup/overview' && req.method === 'GET') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      return sendJson(res, 200, getBankAdminOverview());
    }
    if (p === '/miniapp/api/opryup/config' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, { ok: true, config: await updateBankConfig(b, ctx.actor) });
    }
    if (p === '/miniapp/api/opryup/sync-catalog' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const gifts = await syncGiftCatalogFromServer(ctx.actor);
      return sendJson(res, 200, { ok: true, count: gifts.length, gifts });
    }
    const depMatch = p.match(/^\/miniapp\/api\/opryup\/deposits\/([^/]+)\/(confirm|reject)$/);
    if (depMatch && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      if (depMatch[2] === 'confirm') {
        const out = confirmDeposit(depMatch[1], { creditAs: b.creditAs || 'stars', actor: ctx.actor, customStars: b.customStars ?? null });
        await notifyUserViaBankBot(out.deposit.user_id, `✅ Депозит ${out.deposit.code} подтверждён!\n${out.deposit.credit_as === 'gift' ? `🎁 Подарок «${out.deposit.gift_title}» добавлен в инвентарь.` : `⭐ Начислено ${out.deposit.stars_value} ⭐`}\n💰 Баланс: ${out.wallet.stars_balance} ⭐`);
        return sendJson(res, 200, out);
      }
      const out = rejectDeposit(depMatch[1], b.reason || '', ctx.actor);
      await notifyUserViaBankBot(out.deposit.user_id, `❌ Депозит ${out.deposit.code} отклонён.`);
      return sendJson(res, 200, out);
    }
    const wdrMatch = p.match(/^\/miniapp\/api\/opryup\/withdrawals\/([^/]+)\/(approve|reject)$/);
    if (wdrMatch && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      if (wdrMatch[2] === 'approve') {
        const out = await approveWithdrawal(wdrMatch[1], ctx.actor);
        await notifyUserViaBankBot(out.withdrawal.user_id, `✅ Вывод ${out.withdrawal.id} выполнен!\n${out.withdrawal.mode === 'stars' ? `⭐ Начислено ${out.withdrawal.net_stars} ⭐` : `🎁 Подарок «${out.withdrawal.gift_title}» отправлен в ваш FocusGram!`}`);
        return sendJson(res, 200, out);
      }
      const out = rejectWithdrawal(wdrMatch[1], b.reason || '', ctx.actor);
      await notifyUserViaBankBot(out.withdrawal.user_id, `❌ Заявка на вывод ${out.withdrawal.id} отклонена. ${out.withdrawal.gross_stars} ⭐ возвращены на баланс.`);
      return sendJson(res, 200, out);
    }
    if (p === '/miniapp/api/opryup/promo' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, { ok: true, promo: createPromo({ code: b.code, stars: b.stars, maxUses: b.maxUses, active: b.active !== false }, ctx.actor) });
    }
    if (p === '/miniapp/api/opryup/wallet-adjust' && req.method === 'POST') {
      const ctx = requireOwner(req, res); if (!ctx) return;
      const b = await readJson(req);
      return sendJson(res, 200, await adjustWalletBalance(b.target ?? b.user_id, b.delta, ctx.actor, b.note || ''));
    }

    // Direct APK / ZIP downloads
    if (p === '/download/FocusGram.apk' || p === '/download/FocusGram-APK.zip' || p === '/download/FocusGram.apk' || p === '/download/FocusGram-APK.zip') {
      const fname = p.endsWith('.zip') ? 'FocusGram-APK.zip' : 'FocusGram.apk';
      const downloadName = p === '/download/FocusGram.apk' ? 'FocusGram.apk' : fname;
      const candidates = [
        `/sdcard/Download/${fname}`,
        path.join(os.homedir(), 'storage/downloads', fname),
      ];
      const file = candidates.find((c) => fs.existsSync(c));
      if (!file) return sendJson(res, 404, { error: `${fname} не найден` });
      const st = fs.statSync(file);
      res.writeHead(200, {
        'content-type': p.endsWith('.zip') ? 'application/zip' : 'application/vnd.android.package-archive',
        'content-length': st.size,
        'content-disposition': `attachment; filename="${downloadName}"`,
      });
      return fs.createReadStream(file).pipe(res);
    }

    // Hosted OpryUp Casino inside FocusGram (/opryup & its Vite root assets)
    const OPRYUP_DIR = path.join(PUBLIC_DIR, 'opryup');
    const isOpryUpAsset = p.startsWith('/opryup') || /^\/(assets|gifts|lottie|stars)\//.test(p) || ['/favicon.svg', '/icons.svg', '/og.png'].includes(p);
    if (isOpryUpAsset) {
      const rel = p === '/opryup' || p === '/opryup/' ? '/index.html' : p.replace(/^\/opryup/, '');
      const safeRel = path.normalize(rel).replace(/^(\.\.[/\\])+/, '');
      const target = path.join(OPRYUP_DIR, safeRel);
      if (target.startsWith(OPRYUP_DIR) && fs.existsSync(target) && fs.statSync(target).isFile()) {
        const ext = path.extname(target).toLowerCase();
        res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
        return fs.createReadStream(target).pipe(res);
      }
      if (p.startsWith('/opryup')) {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        return fs.createReadStream(path.join(OPRYUP_DIR, 'index.html')).pipe(res);
      }
    }

    // Static Mini App UI
    const filePath = p === '/' ? '/index.html' : p;
    const safePath = path.normalize(filePath).replace(/^(\.\.[/\\])+/, '');
    const full = path.join(PUBLIC_DIR, safePath);
    if (full.startsWith(PUBLIC_DIR) && fs.existsSync(full) && fs.statSync(full).isFile()) {
      const ext = path.extname(full);
      res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream' });
      return fs.createReadStream(full).pipe(res);
    }
    const idx = path.join(PUBLIC_DIR, 'index.html');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return fs.createReadStream(idx).pipe(res);
  } catch (err) {
    const msg = err?.message || 'Внутренняя ошибка сервера';
    const status = msg.startsWith('⛔') ? 403 : 500;
    return sendJson(res, status, { error: msg });
  }
});

server.listen(PORT, BIND, () => {
  console.log(`FocusGram Owner & 4-Level Admin Panel listening on http://${BIND}:${PORT}`);
  restartBots();
  setTimeout(() => {
    const ov = getBankAdminOverview();
    if (!ov.giftMap.length) syncGiftCatalogFromServer('startup').catch(() => {});
  }, 3000);
});
