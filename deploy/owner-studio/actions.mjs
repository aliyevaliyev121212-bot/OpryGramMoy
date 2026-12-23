import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  addAudit,
  addDropRecord,
  buildAdminLinks,
  consumeAdminStars,
  findAdminById,
  findAdminByRecordId,
  findAdminByUsername,
  getLevelConfig,
  getLevels,
  hasPermission,
  listAdmins,
  refundAdminStars,
  removeAdmin,
  resetAdminQuota,
  sanitizeAdmin,
  upsertAdmin,
} from './store.mjs';
import { callUpstream, callUpstreamMultipart, cmdId, extractAccountsList, resolveUser } from './upstream.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_PACK_DIRS = [
  path.join(__dirname, 'packs'),
  '/sdcard/Download/oprygram-packs',
  path.join(os.homedir(), 'storage/downloads/oprygram-packs'),
];

export const STOCK_TELEGRAM_GIFT_TITLES = new Set([
  'love heart',
  'teddy bear',
  'gift box',
  'red rose',
  'birthday cake',
  'bouquet of flowers',
  'champagne bottle',
  'football bear',
  'diamond ring',
  'gem',
  'trophy',
  'stellar rocket',
  'cookie heart',
]);

// Подарки, которые должны быть доступны в «Купить / Подарить» первыми
export const CORE_STOCK_GIFT_SLUGS = [
  'teddy-bear',   // Мишка — 15 ★
  'love-heart',   // Сердце — 15 ★
  'gift-box',     // Подарок — 25 ★
  'red-rose',     // Роза — 25 ★
  'birthday-cake',// Торт — 50 ★
  'bouquet-of-flowers',
  'champagne-bottle',
  'football-bear',
  'diamond-ring', // Кольцо — 100 ★
  'gem',
  'trophy',
  'stellar-rocket', // Ракета — 200 ★
];

function assertPerm(ctx, perm) {
  if (!hasPermission(ctx.role, ctx.level, perm)) {
    const need = permHint(perm);
    throw new Error(`⛔ Недостаточно прав (${ctx.role === 'owner' ? 'Owner' : `L${ctx.level}`}). Нужно: ${need}`);
  }
}

function permHint(perm) {
  const levels = getLevels();
  for (const k of ['1', '2', '3', '4']) {
    if (levels[k]?.permissions?.includes(perm)) return `уровень L${k}+`;
  }
  return '👑 Owner';
}

function getLiveAdmin(ctx) {
  if (ctx.role !== 'admin') return null;
  if (ctx.adminId) return findAdminByRecordId(ctx.adminId);
  if (ctx.userId) return findAdminById(ctx.userId);
  return null;
}

export async function execStats(ctx) {
  assertPerm(ctx, 'stats');
  const r = await callUpstream('GET', '/api/dashboard');
  if (!r.ok) throw new Error(r.data?.error || `HTTP ${r.status}`);
  return r.data;
}

export async function execUsers(ctx, q = '', limit = 50) {
  assertPerm(ctx, 'users');
  const qs = q ? `?q=${encodeURIComponent(q)}&limit=${limit}` : `?limit=${limit}`;
  const r = await callUpstream('GET', `/api/accounts${qs}`);
  if (!r.ok) throw new Error(r.data?.error || `HTTP ${r.status}`);
  return r.data;
}

export async function execGiftCatalog(ctx) {
  if (ctx.role !== 'owner' && !hasPermission(ctx.role, ctx.level, 'gift') && !hasPermission(ctx.role, ctx.level, 'gift_upgrade')) {
    throw new Error('⛔ Каталог подарков доступен с уровня L2+');
  }
  const r = await callUpstream('GET', '/api/star-gift-catalog');
  if (!r.ok) throw new Error(r.data?.error || `HTTP ${r.status}`);
  return r.data;
}

export async function execGrantStars(ctx, { target, amount, reason = '' }) {
  assertPerm(ctx, 'stars');
  const amt = Math.floor(Number(amount));
  if (!Number.isFinite(amt) || amt <= 0) throw new Error('Укажите положительное количество Stars');
  const user = await resolveUser(target);

  let quota = null;
  let adminRec = null;
  if (ctx.role === 'admin') {
    adminRec = getLiveAdmin(ctx);
    if (!adminRec) throw new Error('Запись администратора не найдена');
    quota = consumeAdminStars(adminRec, amt);
  }

  try {
    const r = await callUpstream('POST', '/api/actions/grant-stars', {
      command_id: cmdId('stars'),
      reason: String(reason || `${ctx.actor} grant-stars`),
      confirm: true,
      user_id: user.user_id,
      amount: amt,
    });
    if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
    addAudit({
      actor: ctx.actor,
      role: ctx.role,
      level: ctx.level,
      action: 'grant_stars',
      target: user.username ? `@${user.username} (#${user.user_id})` : `#${user.user_id}`,
      amount: amt,
      status: 'ok',
      note: reason || '',
    });
    return { ok: true, user, amount: amt, quota, result: r.data };
  } catch (err) {
    if (adminRec) refundAdminStars(adminRec, amt);
    addAudit({
      actor: ctx.actor,
      role: ctx.role,
      level: ctx.level,
      action: 'grant_stars',
      target: user.username ? `@${user.username} (#${user.user_id})` : `#${user.user_id}`,
      amount: amt,
      status: 'error',
      note: err.message,
    });
    throw err;
  }
}

export async function execGrantPremium(ctx, { target, months, reason = '' }) {
  assertPerm(ctx, 'premium');
  const m = Math.floor(Number(months));
  if (!Number.isFinite(m) || m < 1 || m > 120) throw new Error('Срок Premium: от 1 до 120 мес.');
  if (ctx.role === 'admin') {
    const lvl = getLevelConfig(ctx.level);
    const maxM = Number(lvl?.maxPremiumMonths || 0);
    if (maxM > 0 && m > maxM) {
      throw new Error(`⛔ Для ${lvl?.badge || `L${ctx.level}`} максимум Premium за раз: ${maxM} мес.`);
    }
  }
  const user = await resolveUser(target);
  const r = await callUpstream('POST', '/api/actions/grant-premium', {
    command_id: cmdId('prem'),
    reason: String(reason || `${ctx.actor} grant-premium`),
    confirm: true,
    user_id: user.user_id,
    months: m,
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, level: ctx.level, action: 'grant_premium',
    target: user.username ? `@${user.username} (#${user.user_id})` : `#${user.user_id}`,
    amount: `${m}m`, status: 'ok', note: reason || '',
  });
  return { ok: true, user, months: m, result: r.data };
}

export async function execGiveGift(ctx, {
  target,
  gift_id,
  message = '',
  hide_name = false,
  upgrade = false,
  model_attribute_id = '0',
  pattern_attribute_id = '0',
  backdrop_attribute_id = '0',
  reason = '',
}) {
  assertPerm(ctx, upgrade ? 'gift_upgrade' : 'gift');
  const gid = Number(gift_id);
  if (!Number.isFinite(gid) || gid <= 0) throw new Error('Выберите подарок (gift_id)');
  const user = await resolveUser(target);
  const body = {
    command_id: cmdId('gift'),
    reason: String(reason || `${ctx.actor} give-gift`),
    confirm: true,
    user_id: user.user_id,
    gift_id: gid,
    message: String(message || ''),
    hide_name: Boolean(hide_name),
    upgrade: Boolean(upgrade),
  };
  if (upgrade) {
    if (model_attribute_id && String(model_attribute_id) !== '0') body.model_attribute_id = String(model_attribute_id);
    if (pattern_attribute_id && String(pattern_attribute_id) !== '0') body.pattern_attribute_id = String(pattern_attribute_id);
    if (backdrop_attribute_id && String(backdrop_attribute_id) !== '0') body.backdrop_attribute_id = String(backdrop_attribute_id);
  }
  const r = await callUpstream('POST', '/api/actions/give-star-gift', body);
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, level: ctx.level, action: upgrade ? 'give_gift_nft' : 'give_gift',
    target: user.username ? `@${user.username} (#${user.user_id})` : `#${user.user_id}`,
    amount: gid, status: 'ok', note: [message, model_attribute_id && model_attribute_id !== '0' ? `model=${model_attribute_id}` : '', reason].filter(Boolean).join(' · '),
  });
  return { ok: true, user, gift_id: gid, upgrade: Boolean(upgrade), result: r.data };
}

export async function execGetGiftCollectibles(ctx, giftId) {
  if (ctx.role !== 'owner' && !hasPermission(ctx.role, ctx.level, 'gift_upgrade') && !hasPermission(ctx.role, ctx.level, 'gift')) {
    throw new Error('⛔ Недостаточно прав');
  }
  const gid = Number(giftId);
  if (!Number.isFinite(gid) || gid <= 0) throw new Error('Неверный gift_id');
  const r = await callUpstream('GET', `/api/star-gift-catalog/${gid}/collectibles`);
  if (!r.ok) throw new Error(r.data?.error || `HTTP ${r.status}`);
  return r.data;
}

export async function execSetVerified(ctx, { target, verified, reason = '' }) {
  assertPerm(ctx, 'verify');
  const user = await resolveUser(target);
  const r = await callUpstream('POST', '/api/actions/set-verified', {
    command_id: cmdId('ver'),
    reason: String(reason || `${ctx.actor} set-verified`),
    confirm: true,
    user_id: user.user_id,
    verified: Boolean(verified),
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, level: ctx.level, action: 'set_verified',
    target: user.username ? `@${user.username} (#${user.user_id})` : `#${user.user_id}`,
    amount: verified ? 'on' : 'off', status: 'ok', note: reason || '',
  });
  return { ok: true, user, verified: Boolean(verified), result: r.data };
}

export async function execSetProfile(ctx, { target, first_name, last_name = '', reason = '' }) {
  assertPerm(ctx, 'profile');
  const fn = String(first_name || '').trim();
  if (!fn) throw new Error('Укажите новое имя');
  const user = await resolveUser(target);
  const r = await callUpstream('POST', '/api/actions/set-account-profile', {
    command_id: cmdId('prof'),
    reason: String(reason || `${ctx.actor} set-profile`),
    confirm: true,
    user_id: user.user_id,
    first_name: fn,
    last_name: String(last_name || '').trim(),
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, level: ctx.level, action: 'set_profile',
    target: user.username ? `@${user.username} (#${user.user_id})` : `#${user.user_id}`,
    status: 'ok', note: `${fn} ${last_name}`.trim(),
  });
  return { ok: true, user, result: r.data };
}

export async function execSetFrozen(ctx, { target, frozen, reason = '' }) {
  assertPerm(ctx, 'freeze');
  const user = await resolveUser(target);
  const r = await callUpstream('POST', '/api/actions/set-frozen', {
    command_id: cmdId('frz'),
    reason: String(reason || `${ctx.actor} set-frozen`),
    confirm: true,
    user_id: user.user_id,
    frozen: Boolean(frozen),
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, level: ctx.level, action: 'set_frozen',
    target: user.username ? `@${user.username} (#${user.user_id})` : `#${user.user_id}`,
    amount: frozen ? 'freeze' : 'unfreeze', status: 'ok', note: reason || '',
  });
  return { ok: true, user, frozen: Boolean(frozen), result: r.data };
}

export async function execMintUsername(ctx, { username, target, reason = '' }) {
  assertPerm(ctx, 'nft_username');
  const clean = String(username || '').replace(/^@/, '').trim();
  if (!clean) throw new Error('Укажите NFT-юзернейм');
  const user = target ? await resolveUser(target) : { user_id: 0, username: '' };
  const r = await callUpstream('POST', '/api/actions/mint-collectible-username', {
    command_id: cmdId('nft'),
    reason: String(reason || `${ctx.actor} mint-username`),
    confirm: true,
    username: clean,
    owner_user_id: user.user_id || 0,
    currency: 'USD',
    amount: 0,
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, level: ctx.level, action: 'mint_nft_username',
    target: `@${clean} -> #${user.user_id || 0}`, status: 'ok', note: reason || '',
  });
  return { ok: true, username: clean, user, result: r.data };
}

export async function execRevokeSessions(ctx, { target, reason = '' }) {
  assertPerm(ctx, 'revoke_sessions');
  const user = await resolveUser(target);
  const r = await callUpstream('POST', '/api/actions/revoke-sessions', {
    command_id: cmdId('ses'),
    reason: String(reason || `${ctx.actor} revoke-sessions`),
    confirm: true,
    user_id: user.user_id,
    revoke_all: true,
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, level: ctx.level, action: 'revoke_sessions',
    target: user.username ? `@${user.username} (#${user.user_id})` : `#${user.user_id}`,
    status: 'ok', note: reason || '',
  });
  return { ok: true, user, result: r.data };
}

export async function execBroadcast(ctx, { message, target_mode = 'all', user_ids = '', reason = '' }) {
  assertPerm(ctx, 'broadcast');
  const text = String(message || '').trim();
  if (!text) throw new Error('Текст рассылки пуст');
  const mode = target_mode === 'selected' ? 'selected' : 'all';
  const ids = mode === 'selected'
    ? String(user_ids || '').split(/[,\s]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0)
    : [];
  const r = await callUpstream('POST', '/api/actions/create-broadcast', {
    command_id: cmdId('bc'),
    reason: String(reason || `${ctx.actor} broadcast`),
    confirm: true,
    message: text,
    target_mode: mode,
    user_ids: ids,
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, level: ctx.level, action: 'broadcast',
    target: mode === 'all' ? 'ALL' : `${ids.length} users`, status: 'ok', note: text.slice(0, 100),
  });
  return { ok: true, result: r.data };
}

// ===== OWNER-ONLY ACTIONS =====

export async function execSetPhone(ctx, { target, phone, reason = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Смена номера доступна только 👑 Owner');
  const cleanPhone = String(phone || '').replace(/[^\d]/g, '');
  if (cleanPhone.length < 5) throw new Error('Введите корректный номер (только цифры, например 79991234567)');
  const user = await resolveUser(target);
  const r = await callUpstream('POST', '/api/actions/set-account-phone', {
    command_id: cmdId('phn'),
    reason: String(reason || 'Owner set-phone'),
    confirm: true,
    user_id: user.user_id,
    phone: cleanPhone,
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, action: 'set_phone',
    target: user.username ? `@${user.username} (#${user.user_id})` : `#${user.user_id}`,
    amount: cleanPhone, status: 'ok', note: reason || '',
  });
  return { ok: true, user, phone: cleanPhone, result: r.data };
}

export async function execSetUsername(ctx, { target, username, reason = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Смена юзернейма доступна только 👑 Owner');
  const clean = String(username || '').replace(/^@/, '').trim();
  const user = await resolveUser(target);
  const r = await callUpstream('POST', '/api/actions/set-account-username', {
    command_id: cmdId('usr'),
    reason: String(reason || 'Owner set-username'),
    confirm: true,
    user_id: user.user_id,
    username: clean,
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({
    actor: ctx.actor, role: ctx.role, action: 'set_username',
    target: `#${user.user_id} -> @${clean}`, status: 'ok', note: reason || '',
  });
  return { ok: true, user, username: clean, result: r.data };
}

export async function execToggleGiftDrop(ctx, { gift_id, enabled, reason = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Дроп подарков доступен только 👑 Owner');
  const gid = Number(gift_id);
  if (!Number.isFinite(gid) || gid <= 0) throw new Error('Укажите gift_id');
  const r = await callUpstream('POST', '/api/actions/set-star-gift-catalog-enabled', {
    command_id: cmdId('drop'),
    reason: String(reason || (enabled ? 'Owner gift drop ON' : 'Owner gift drop OFF')),
    confirm: true,
    gift_id: gid,
    enabled: Boolean(enabled),
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addDropRecord({ actor: ctx.actor, action: enabled ? 'enable_gift' : 'disable_gift', gift_id: gid });
  addAudit({
    actor: ctx.actor, role: ctx.role, action: 'gift_drop_toggle',
    target: `gift #${gid}`, amount: enabled ? 'ON' : 'OFF', status: 'ok', note: reason || '',
  });
  return { ok: true, gift_id: gid, enabled: Boolean(enabled), result: r.data };
}

export async function execImportGiftPack(ctx, { pack_id, titles = null, reason = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Импорт дроп-паков доступен только 👑 Owner');
  if (!pack_id) throw new Error('Укажите pack_id');
  const body = {
    command_id: cmdId('gpack'),
    reason: String(reason || 'Owner import gift pack'),
    confirm: true,
    pack_id: String(pack_id),
  };
  if (Array.isArray(titles) && titles.length) body.titles = titles;
  const r = await callUpstream('POST', '/api/actions/import-gift-pack', body);
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addDropRecord({ actor: ctx.actor, action: 'import_pack', pack_id: String(pack_id) });
  addAudit({
    actor: ctx.actor, role: ctx.role, action: 'import_gift_pack',
    target: String(pack_id), status: 'ok', note: reason || '',
  });
  return { ok: true, result: r.data };
}

const EXCLUDED_PACKS = new Set(['grind-pack.zip', 'energy-pack.zip']);

function findPackFile(fileName) {
  for (const dir of LOCAL_PACK_DIRS) {
    const p = path.join(dir, fileName);
    if (fs.existsSync(p)) return p;
  }
  return '';
}

let cachedTgTemplates = null;
export function listTelegramGiftTemplates() {
  if (cachedTgTemplates) return cachedTgTemplates;
  const packPath = findPackFile('telegram-full-upgradeable.zip') || findPackFile('telegram-full-catalog.zip');
  if (!packPath) return [];
  try {
    const raw = execFileSync('unzip', ['-p', packPath, 'pack.json'], { encoding: 'utf8', maxBuffer: 6 * 1024 * 1024, timeout: 5000 });
    const pj = JSON.parse(raw);
    const list = (pj.gifts || []).map((g) => ({
      slug: String(g.id_slug || makeSlug(g.title)),
      title: String(g.title || ''),
      stars: Number(g.stars || 25),
      convert_stars: Number(g.convert_stars || 20),
      base_animation: String(g.base_animation || ''),
      limited: Boolean(g.limited),
      availability_total: Number(g.availability_total || 0),
    }));
    cachedTgTemplates = { packPath, list };
    return list;
  } catch {
    return [];
  }
}

function resolveTelegramTemplateAnimation(slugOrTitle) {
  const q = String(slugOrTitle || '').trim().toLowerCase();
  if (!q) return null;
  listTelegramGiftTemplates();
  if (!cachedTgTemplates?.list?.length) return null;
  const list = cachedTgTemplates.list;
  const qSlug = makeSlug(q, '');
  // 1. Exact slug or title match
  let match = list.find((g) => g.slug === q || g.title.toLowerCase() === q || (qSlug && g.slug === qSlug));
  // 2. Substring match (e.g. "Black Plush Pepe" -> "Plush Pepe")
  if (!match) {
    match = list
      .filter((g) => q.includes(g.title.toLowerCase()) || (qSlug && qSlug.includes(g.slug)))
      .sort((a, b) => b.title.length - a.title.length)[0];
  }
  // 3. Token / fuzzy prefix match (e.g. "Plush Peppe" / "Black Pep" -> "Plush Pepe")
  if (!match) {
    const qWords = q.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && w !== 'black' && w !== 'dark' && w !== 'gold' && w !== 'nft');
    let bestScore = 0;
    for (const g of list) {
      const tWords = g.title.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
      let score = 0;
      for (const qw of qWords) {
        for (const tw of tWords) {
          if (tw === qw) score += 10;
          else if (tw.startsWith(qw) || qw.startsWith(tw)) score += 6;
          else if (tw.slice(0, 3) === qw.slice(0, 3)) score += 3;
        }
      }
      if (score > bestScore) { bestScore = score; match = g; }
    }
    if (bestScore < 6) match = null;
  }
  if (!match || !match.base_animation) return null;
  const buf = execFileSync('unzip', ['-p', cachedTgTemplates.packPath, match.base_animation], { maxBuffer: 2 * 1024 * 1024, timeout: 4000 });
  if (!buf?.length) return null;
  return { template: match, animBuf: buf, animFile: match.base_animation.endsWith('.json') ? 'base.json' : 'base.tgs' };
}

export function listLocalGiftPacks() {
  const seen = new Set();
  const out = [];
  for (const dir of LOCAL_PACK_DIRS) {
    try {
      if (!fs.existsSync(dir)) continue;
      for (const name of fs.readdirSync(dir)) {
        const low = name.toLowerCase();
        if (!low.endsWith('.zip') || seen.has(name) || EXCLUDED_PACKS.has(low)) continue;
        seen.add(name);
        const full = path.join(dir, name);
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        let meta = { pack_name: name.replace(/\.zip$/i, ''), author: 'FocusGram', description: '', giftsCount: null };
        try {
          const raw = execFileSync('unzip', ['-p', full, 'pack.json'], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, timeout: 3000 });
          const pj = JSON.parse(raw);
          meta = {
            pack_name: String(pj.pack_name || meta.pack_name),
            author: String(pj.author || 'FocusGram'),
            description: String(pj.description || ''),
            giftsCount: Array.isArray(pj.gifts) ? pj.gifts.length : null,
          };
        } catch {}
        out.push({
          fileName: name,
          path: full,
          sizeBytes: stat.size,
          ...meta,
        });
      }
    } catch {}
  }
  return out;
}

export async function execUploadGiftPack(ctx, { buffer, fileName = 'pack.zip', reason = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Загрузка паков доступна только 👑 Owner');
  if (!buffer || !buffer.length) throw new Error('Пустой .zip файл пакета');
  const fd = new FormData();
  fd.set('metadata', JSON.stringify({
    command_id: cmdId('upack'),
    reason: String(reason || `Upload gift pack ${fileName}`),
    confirm: true,
  }));
  fd.set('file', new Blob([buffer], { type: 'application/zip' }), String(fileName || 'pack.zip'));
  const r = await callUpstreamMultipart('/api/actions/upload-gift-pack', fd);
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addDropRecord({ actor: ctx.actor, action: 'upload_pack', pack_id: String(fileName) });
  addAudit({
    actor: ctx.actor, role: ctx.role, action: 'upload_gift_pack',
    target: String(fileName), status: 'ok', note: reason || '',
  });
  return { ok: true, result: r.data };
}

function stockTitleSet() {
  const titles = new Set(STOCK_TELEGRAM_GIFT_TITLES);
  try {
    const idxPath = path.join(__dirname, 'packs', 'telegram-gifts-index.json');
    if (fs.existsSync(idxPath)) {
      const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
      const bySlug = new Map((Array.isArray(idx) ? idx : []).map((g) => [String(g.slug || ''), String(g.title || '').trim().toLowerCase()]));
      for (const slug of CORE_STOCK_GIFT_SLUGS) {
        const title = bySlug.get(slug);
        if (title) titles.add(title);
      }
    }
  } catch {}
  return titles;
}

function normalizeGiftName(s) {
  return String(s || '').trim().toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export async function execEnableStockGifts(ctx, reason = '') {
  if (ctx.role !== 'owner') throw new Error('⛔ Только 👑 Owner');
  const wanted = stockTitleSet();
  const loadCatalog = async () => {
    const cat = await execGiftCatalog(ctx);
    return cat.rows || cat.items || cat.gifts || (Array.isArray(cat) ? cat : []);
  };
  let list = await loadCatalog();
  let importedPack = null;

  // Если нужных подарков ещё нет в каталоге — импортируем полный пак Telegram (151 подарок)
  const hasWanted = list.some((g) => wanted.has(normalizeGiftName(g.Title ?? g.title ?? '')));
  if (!hasWanted) {
    const fullPack = findPackFile('telegram-full-upgradeable.zip') ? 'telegram-full-upgradeable.zip'
      : (findPackFile('telegram-stock-11.zip') ? 'telegram-stock-11.zip' : '');
    if (fullPack) {
      try {
        importedPack = await execUploadAndImportLocalPack(ctx, { fileName: fullPack, autoImport: true, enableStock: false, reason: reason || 'Import Telegram stock gifts' });
        list = await loadCatalog();
      } catch (e) {
        console.error('[enable-stock] import failed:', e.message);
      }
    }
  }

  const targets = list.filter((g) => wanted.has(normalizeGiftName(g.Title ?? g.title ?? '')));
  let enabledCount = 0;
  let alreadyOn = 0;
  const titles = [];
  for (const g of targets) {
    const gid = Number(g.GiftID ?? g.gift_id ?? g.id);
    if (!gid) continue;
    titles.push(String(g.Title ?? g.title ?? `Gift ${gid}`));
    if (Boolean(g.Enabled ?? g.enabled ?? false)) {
      alreadyOn += 1;
      continue;
    }
    await execToggleGiftDrop(ctx, { gift_id: gid, enabled: true, reason: reason || 'Enable stock Telegram gifts' });
    enabledCount += 1;
  }
  return { ok: true, matched: targets.length, enabledCount, alreadyOn, titles, importedPack: Boolean(importedPack), up: importedPack || undefined };
}

/**
 * «Удали все подарки и добавь в стоковые»:
 * 1) отключает ВСЕ текущие позиции каталога (убирает самодельные/заготовленные ценники),
 * 2) импортирует из официального ZIP Telegram ТОЛЬКО настоящие стоковые подарки
 *    с оригинальными ценами и анимациями,
 * 3) включает только их — ровно то, что видно в «Купить / Подарить» в приложении.
 */
export async function execResetToStockGifts(ctx, reason = '') {
  if (ctx.role !== 'owner') throw new Error('⛔ Только 👑 Owner');
  const note = reason || 'Удалить все подарки и оставить настоящие стоковые Telegram';
  const wanted = [...stockTitleSet()];
  const norm = normalizeGiftName;
  const rowsOf = (cat) => cat?.rows || cat?.items || cat?.gifts || (Array.isArray(cat) ? cat : []);

  // Шаг 1: убираем из витрины всё текущее
  const before = rowsOf(await execGiftCatalog(ctx));
  let disabled = 0;
  for (const g of before) {
    const gid = Number(g.GiftID ?? g.gift_id ?? g.id);
    if (gid > 0 && Boolean(g.Enabled ?? g.enabled ?? false)) {
      await execToggleGiftDrop(ctx, { gift_id: gid, enabled: false, reason: note });
      disabled += 1;
    }
  }

  // Шаг 2: импортируем только оригинальные стоковые подарки из настоящего ZIP Telegram
  const packPath = findPackFile('telegram-full-upgradeable.zip') || findPackFile('telegram-full-catalog.zip') || findPackFile('telegram-stock-11.zip');
  let importedPack = null;
  let importError = null;
  if (packPath) {
    try {
      const buf = fs.readFileSync(packPath);
      const up = await execUploadGiftPack(ctx, { buffer: buf, fileName: path.basename(packPath), reason: note });
      const packId = up.result?.details?.pack_id || up.result?.pack_id || up.result?.id || '';
      if (packId) {
        const isStockOnlyPack = path.basename(packPath) === 'telegram-stock-11.zip';
        await execImportGiftPack(ctx, { pack_id: packId, titles: isStockOnlyPack ? null : wanted, reason: note });
        importedPack = path.basename(packPath);
      }
    } catch (e) {
      importError = e.message;
    }
  }

  // Шаг 3: включаем ТОЛЬКО стоковые, с их настоящими ценами из пакета
  const after = rowsOf(await execGiftCatalog(ctx));
  const enabled = [];
  for (const g of after) {
    const gid = Number(g.GiftID ?? g.gift_id ?? g.id);
    const title = String(g.Title ?? g.title ?? '');
    if (!gid || !wanted.includes(norm(title))) continue;
    if (!Boolean(g.Enabled ?? g.enabled ?? false)) {
      await execToggleGiftDrop(ctx, { gift_id: gid, enabled: true, reason: note });
    }
    enabled.push({ gift_id: gid, title, stars: Number(g.Stars ?? g.stars ?? 0) });
  }
  enabled.sort((a, b) => a.stars - b.stars || a.title.localeCompare(b.title));
  addAudit({ actor: ctx.actor, role: ctx.role, action: 'reset_to_stock_gifts', target: `${disabled} -> ${enabled.length}`, status: 'ok', note });
  return {
    ok: enabled.length > 0,
    disabled,
    enabledCount: enabled.length,
    titles: enabled.map((x) => x.title),
    gifts: enabled,
    importedPack: importedPack || undefined,
    importError: importError || undefined,
    message: `✓ Очищено ${disabled} шт. · включены настоящие стоковые Telegram (${enabled.length} шт.) с оригинальными ценами`,
  };
}

export async function execUploadAndImportLocalPack(ctx, { fileName, autoImport = true, enableStock = true, reason = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Только 👑 Owner');
  const packs = listLocalGiftPacks();
  const found = packs.find((p) => p.fileName === fileName);
  if (!found) throw new Error(`Локальный пак ${fileName} не найден`);
  const buf = fs.readFileSync(found.path);
  const up = await execUploadGiftPack(ctx, { buffer: buf, fileName: found.fileName, reason: reason || `Upload ${found.pack_name}` });

  let packId = up.result?.details?.pack_id || up.result?.pack_id || up.result?.id || '';
  if (!packId) {
    const listRes = await callUpstream('GET', '/api/gift-packs');
    const arr = listRes.data?.packs || listRes.data?.rows || listRes.data?.items || (Array.isArray(listRes.data) ? listRes.data : []);
    const matched = arr.find((x) => String(x.name || x.pack_name || '').toLowerCase() === found.pack_name.toLowerCase()) || arr[arr.length - 1];
    packId = matched?.id || '';
  }

  let imported = null;
  if (autoImport && packId) {
    imported = await execImportGiftPack(ctx, { pack_id: packId, reason: reason || `Auto-import ${found.pack_name}` });
  }
  let stockResult = null;
  if (autoImport && enableStock && fileName === 'telegram-full-catalog.zip') {
    try { stockResult = await execEnableStockGifts(ctx, 'Auto-enable stock Telegram gifts'); } catch {}
  }
  return { ok: true, pack: found, pack_id: packId, uploaded: up.result, imported: imported?.result || null, stockResult };
}

export async function execDeleteGiftPack(ctx, { pack_id, reason = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Только 👑 Owner');
  if (!pack_id) throw new Error('Укажите pack_id');
  const r = await callUpstream('POST', '/api/actions/delete-gift-pack', {
    command_id: cmdId('dpack'),
    reason: String(reason || 'Owner delete gift pack'),
    confirm: true,
    pack_id: String(pack_id),
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({ actor: ctx.actor, role: ctx.role, action: 'delete_gift_pack', target: String(pack_id), status: 'ok', note: reason || '' });
  return { ok: true, result: r.data };
}

export async function execBulkToggleGiftDrops(ctx, { gift_ids = [], enabled = true, reason = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Только 👑 Owner');
  let ids = Array.isArray(gift_ids) ? gift_ids.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
  if (!ids.length) {
    const cat = await execGiftCatalog(ctx);
    const list = cat.rows || cat.items || cat.gifts || (Array.isArray(cat) ? cat : []);
    ids = list
      .filter((g) => Boolean(g.Enabled ?? g.enabled ?? true) !== Boolean(enabled))
      .map((g) => Number(g.GiftID ?? g.gift_id ?? g.id))
      .filter((n) => Number.isFinite(n) && n > 0);
  }
  let okCount = 0;
  let failCount = 0;
  for (const gid of ids) {
    try {
      await execToggleGiftDrop(ctx, { gift_id: gid, enabled: Boolean(enabled), reason: reason || 'Bulk gift drop toggle' });
      okCount += 1;
    } catch {
      failCount += 1;
    }
  }
  return { ok: true, enabled: Boolean(enabled), updated: okCount, failed: failCount, total: ids.length };
}

export async function execMassGiftDrop(ctx, { gift_id, target_mode = 'selected', user_ids = '', message = '', hide_name = false, upgrade = false, reason = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Массовая раздача доступна только 👑 Owner');
  const gid = Number(gift_id);
  if (!Number.isFinite(gid) || gid <= 0) throw new Error('Выберите gift_id подарка');

  let targets = [];
  if (target_mode === 'all') {
    const data = await execUsers(ctx, '', 100);
    const list = extractAccountsList(data);
    targets = list
      .filter((u) => !(u.is_bot ?? u.IsBot))
      .map((u) => Number(u.id ?? u.ID ?? u.user_id))
      .filter((n) => Number.isFinite(n) && n > 0);
  } else {
    targets = String(user_ids || '')
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (!targets.length) throw new Error('Нет получателей для массовой раздачи');

  let sent = 0;
  let failed = 0;
  for (const t of targets) {
    try {
      await execGiveGift(ctx, {
        target: t,
        gift_id: gid,
        message: message || '🎁 Подарок от FocusGram!',
        hide_name: Boolean(hide_name),
        upgrade: Boolean(upgrade),
        reason: reason || 'Mass gift drop',
      });
      sent += 1;
    } catch {
      failed += 1;
    }
  }
  addDropRecord({ actor: ctx.actor, action: 'mass_gift_drop', gift_id: gid, sent, failed });
  return { ok: true, gift_id: gid, sent, failed, total: targets.length };
}

function buildZipFromFiles(filesMap) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oprpack-'));
  try {
    const zipPath = path.join(tmpDir, 'pack.zip');
    for (const [rel, buf] of Object.entries(filesMap)) {
      const target = path.join(tmpDir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buf);
    }
    execFileSync('python3', [
      '-c',
      'import sys,os,zipfile\nd,zp=sys.argv[1],sys.argv[2]\nwith zipfile.ZipFile(zp,"w",zipfile.ZIP_DEFLATED) as z:\n for r,_,fs in os.walk(d):\n  for f in fs:\n   fp=os.path.join(r,f)\n   if fp!=zp: z.write(fp, os.path.relpath(fp, d))',
      tmpDir,
      zipPath,
    ]);
    return fs.readFileSync(zipPath);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function makeSlug(str, fallback = 'gift') {
  const s = String(str || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return s || `${fallback}-${Date.now().toString(36)}`;
}

const DEFAULT_UNIQUE_BACKDROPS = [
  { name: 'Onyx Black', backdrop_id: 901, rarity_permille: 200, sort_order: 0, center_color: 0x161922, edge_color: 0x050608, pattern_color: 0x3b4254, text_color: 0xffffff },
  { name: 'Obsidian Purple', backdrop_id: 902, rarity_permille: 250, sort_order: 1, center_color: 0x2c1b47, edge_color: 0x0b0714, pattern_color: 0x7c5cff, text_color: 0xffffff },
  { name: 'Midnight Blue', backdrop_id: 903, rarity_permille: 250, sort_order: 2, center_color: 0x17315e, edge_color: 0x070e1d, pattern_color: 0x3da5ff, text_color: 0xffffff },
  { name: 'Royal Gold', backdrop_id: 904, rarity_permille: 150, sort_order: 3, center_color: 0x6b4c12, edge_color: 0x1c1203, pattern_color: 0xf7c948, text_color: 0xffffff },
  { name: 'Crimson', backdrop_id: 905, rarity_permille: 150, sort_order: 4, center_color: 0x6e1828, edge_color: 0x1c050a, pattern_color: 0xff5d6c, text_color: 0xffffff },
];

async function fetchGiftAnimationBuffer(gid, foundGift = null) {
  const { ensureUpstreamSession } = await import('./upstream.mjs');
  const sess = await ensureUpstreamSession(false);
  const adminUrl = (process.env.TELESRV_ADMIN_UI_URL || 'http://127.0.0.1:2600').replace(/\/+$/, '');
  const res = await fetch(`${adminUrl}/api/star-gift-catalog/${gid}/animation`, {
    headers: { cookie: sess.cookie, origin: adminUrl },
  });
  if (!res.ok) throw new Error('Не удалось скачать базовую анимацию подарка; загрузите .tgs / .json вручную');
  const animBuf = Buffer.from(await res.arrayBuffer());
  const fmt = String(foundGift?.SourceFormat ?? foundGift?.source_format ?? '').toLowerCase();
  return { animBuf, animFile: fmt === 'lottie' ? 'model.json' : 'model.tgs' };
}

export async function execCreateSupplyDrop(ctx, {
  title,
  stars = 100,
  convert_stars = 80,
  supply = 0,
  per_user_limit = 0,
  upgrade_stars = 0,
  add_black_models = false,
  enabled = true,
  source_gift_id = 0,
  template_slug = '',
  fileBuffer = null,
  fileName = 'gift.tgs',
  reason = '',
}) {
  if (ctx.role !== 'owner') throw new Error('⛔ Только 👑 Owner');
  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) throw new Error('Укажите название подарка (например: Plush Pepe или Black Plush Pepe)');
  let resolvedBuf = fileBuffer;
  let resolvedName = fileName;
  if ((!resolvedBuf || !resolvedBuf.length) && Number(source_gift_id) > 0) {
    const srcGid = Number(source_gift_id);
    const cat = await execGiftCatalog(ctx);
    const rows = cat.rows || cat.items || cat.gifts || (Array.isArray(cat) ? cat : []);
    const found = rows.find((g) => Number(g.GiftID ?? g.gift_id ?? g.id) === srcGid);
    const dl = await fetchGiftAnimationBuffer(srcGid, found);
    resolvedBuf = dl.animBuf;
    resolvedName = dl.animFile;
  }
  if (!resolvedBuf || !resolvedBuf.length) {
    const tpl = resolveTelegramTemplateAnimation(template_slug || cleanTitle);
    if (tpl) {
      resolvedBuf = tpl.animBuf;
      resolvedName = tpl.animFile;
    }
  }
  if (!resolvedBuf || !resolvedBuf.length) {
    throw new Error('Не найден скин для подарка. Выберите подарок из списка 151 подарков Telegram или загрузите .tgs/.json');
  }

  const safeExt = String(resolvedName).toLowerCase().endsWith('.json') ? '.json' : '.tgs';
  const animName = `base${safeExt}`;
  const slug = makeSlug(cleanTitle, 'drop');
  const supplyNum = Math.max(0, Math.floor(Number(supply || 0)));
  const perUserNum = Math.max(0, Math.floor(Number(per_user_limit || 0)));
  const starsNum = Math.max(1, Math.floor(Number(stars || 50)));
  const convNum = Math.max(1, Math.floor(Number(convert_stars || Math.floor(starsNum * 0.8))));

  const giftEntry = {
    id_slug: `${slug}-${Date.now().toString(36).slice(-4)}`,
    title: cleanTitle,
    stars: starsNum,
    convert_stars: convNum,
    base_animation: animName,
  };
  if (supplyNum > 0) {
    giftEntry.limited = true;
    giftEntry.availability_total = supplyNum;
  }
  if (perUserNum > 0) {
    giftEntry.limited_per_user = true;
    giftEntry.per_user_total = perUserNum;
  }

  const filesMap = { [animName]: resolvedBuf };

  if (add_black_models) {
    const upStars = Math.max(1, Math.floor(Number(upgrade_stars || Math.max(25, Math.floor(starsNum * 0.5)))));
    const regularModels = ['Original', 'Onyx Black', 'Obsidian', 'Midnight', 'Pure Gold'];
    const craftedModels = [
      { name: 'Black Velvet', rarity: 'rare' },
      { name: 'Eclipse Sovereign', rarity: 'legendary' },
    ];
    let patternEntries = [];
    const patSource = findPackFile('telegram-full-upgradeable.zip') || findPackFile('telegram-stock-11.zip') || findPackFile('grind-pack.zip');
    if (patSource) {
      try {
        for (const pName of ['p-hearts.json', 'p-stars.json', 'p-sparkle.json', 'p-notes.json']) {
          const buf = execFileSync('unzip', ['-p', patSource, pName], { maxBuffer: 512 * 1024, timeout: 3000 });
          if (buf?.length) {
            filesMap[pName] = buf;
            patternEntries.push({ name: pName.replace(/^p-|\.json$/g, '').replace(/^./, (c) => c.toUpperCase()), animation: pName, permille: 250 });
          }
        }
      } catch {}
    }
    if (!patternEntries.length) {
      patternEntries = ['Crown', 'Diamond', 'Star'].map((p) => ({ name: p, animation: animName, permille: 333 }));
    }
    giftEntry.upgrade = {
      upgrade_stars: upStars,
      supply_total: supplyNum > 0 ? supplyNum : 10000,
      slug_prefix: slug,
      models: [
        ...regularModels.map((m, i) => ({ name: m, animation: animName, permille: i === 1 ? 100 : 225 })),
        ...craftedModels.map((m) => ({ name: m.name, animation: animName, permille: 0, crafted: true, rarity: m.rarity })),
      ],
      patterns: patternEntries,
      backdrops: DEFAULT_UNIQUE_BACKDROPS.map((b) => ({
        name: b.name,
        permille: b.rarity_permille,
        center: `#${b.center_color.toString(16).padStart(6, '0')}`,
        edge: `#${b.edge_color.toString(16).padStart(6, '0')}`,
        pattern: `#${b.pattern_color.toString(16).padStart(6, '0')}`,
        text: `#${b.text_color.toString(16).padStart(6, '0')}`,
      })),
    };
  }

  const packName = `Drop ${cleanTitle} ${Date.now().toString(36)}`;
  filesMap['pack.json'] = Buffer.from(JSON.stringify({
    pack_name: packName,
    author: 'FocusGram Owner',
    description: supplyNum > 0 ? `Лимитированный дроп: ${supplyNum} шт.` : 'Дроп FocusGram',
    gifts: [giftEntry],
  }, null, 2));

  const zipBuf = buildZipFromFiles(filesMap);
  const up = await execUploadGiftPack(ctx, { buffer: zipBuf, fileName: `${slug}.zip`, reason: reason || `Create drop ${cleanTitle}` });

  let packId = up.result?.details?.pack_id || up.result?.pack_id || up.result?.id || '';
  if (!packId) {
    const listRes = await callUpstream('GET', '/api/gift-packs');
    const arr = listRes.data?.packs || listRes.data?.rows || listRes.data?.items || (Array.isArray(listRes.data) ? listRes.data : []);
    const matched = arr.find((x) => String(x.name || x.pack_name || '').toLowerCase() === packName.toLowerCase()) || arr[arr.length - 1];
    packId = matched?.id || '';
  }
  if (!packId) throw new Error('Пак загружен, но pack_id не найден');

  const imported = await execImportGiftPack(ctx, { pack_id: packId, reason: reason || `Import drop ${cleanTitle}` });

  // Ensure enabled state matches checkbox
  const cat = await execGiftCatalog(ctx);
  const rows = cat.rows || cat.items || cat.gifts || (Array.isArray(cat) ? cat : []);
  const createdGift = rows.slice().reverse().find((g) => String(g.Title ?? g.title ?? '').trim().toLowerCase() === cleanTitle.toLowerCase());
  if (createdGift) {
    const gid = Number(createdGift.GiftID ?? createdGift.gift_id ?? createdGift.id);
    if (gid && Boolean(createdGift.Enabled ?? createdGift.enabled ?? true) !== Boolean(enabled)) {
      await execToggleGiftDrop(ctx, { gift_id: gid, enabled: Boolean(enabled), reason: 'Set drop visibility' });
    }
  }

  addDropRecord({ actor: ctx.actor, action: 'supply_drop', title: cleanTitle, supply: supplyNum, stars: starsNum });
  return { ok: true, title: cleanTitle, supply: supplyNum, stars: starsNum, pack_id: packId, gift: createdGift || null, imported };
}

export async function execPublishBlackCollectibles(ctx, {
  gift_id,
  upgrade_stars = 25,
  supply_total = 1000,
  slug_prefix = '',
  model_names = ['Onyx Black', 'Obsidian', 'Midnight', 'Pure Gold', 'Diamond'],
  fileBuffer = null,
  fileName = 'model.tgs',
  reason = '',
}) {
  if (ctx.role !== 'owner') throw new Error('⛔ Только 👑 Owner');
  const gid = Number(gift_id);
  if (!Number.isFinite(gid) || gid <= 0) throw new Error('Выберите gift_id');

  const cat = await execGiftCatalog(ctx);
  const rows = cat.rows || cat.items || cat.gifts || (Array.isArray(cat) ? cat : []);
  const found = rows.find((g) => Number(g.GiftID ?? g.gift_id ?? g.id) === gid);
  const prefix = makeSlug(slug_prefix || found?.Title || found?.title || `gift${gid}`);

  let animBuf = fileBuffer;
  let animFile = fileName;
  if (!animBuf || !animBuf.length) {
    const dl = await fetchGiftAnimationBuffer(gid, found);
    animBuf = dl.animBuf;
    animFile = dl.animFile;
  }

  const names = (Array.isArray(model_names) && model_names.length >= 2 ? model_names : ['Onyx Black', 'Obsidian', 'Midnight', 'Pure Gold'])
    .map((s) => String(s).trim())
    .filter(Boolean);
  if (names.length < 2) names.push('Unique Classic');

  const models = names.map((name, i) => ({
    name,
    rarity_permille: i === 0 ? 100 : Math.max(50, Math.floor(900 / Math.max(1, names.length - 1))),
    sort_order: i,
    file_key: `model-${i}`,
  }));
  const patterns = ['Crown', 'Star', 'Diamond'].map((name, i) => ({
    name,
    rarity_permille: 333,
    sort_order: i,
    file_key: `pattern-${i}`,
  }));

  const fd = new FormData();
  fd.set('metadata', JSON.stringify({
    command_id: cmdId('col'),
    reason: String(reason || `Publish unique models for gift #${gid}`),
    confirm: true,
    gift_id: gid,
    upgrade_stars: Math.max(1, Math.floor(Number(upgrade_stars || 25))),
    supply_total: Math.max(1, Math.floor(Number(supply_total || 1000))),
    slug_prefix: prefix,
    models,
    patterns,
    backdrops: DEFAULT_UNIQUE_BACKDROPS,
  }));
  for (const m of models) fd.set(m.file_key, new Blob([animBuf]), animFile);
  for (const p of patterns) fd.set(p.file_key, new Blob([animBuf]), animFile);

  const r = await callUpstreamMultipart('/api/actions/publish-star-gift-collectibles', fd);
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  addAudit({ actor: ctx.actor, role: ctx.role, action: 'publish_collectibles', target: `gift #${gid}`, amount: names.join(','), status: 'ok' });
  return { ok: true, gift_id: gid, models: names, result: r.data };
}

export async function execGrantAdmin(ctx, { target, level, days = 0, note = '', regenerateToken = false, baseOrigin = '' }) {
  if (ctx.role !== 'owner') throw new Error('⛔ Выдача админок доступна только 👑 Owner');
  let user = { user_id: 0, username: '', first_name: '', last_name: '' };
  const rawTarget = String(target || '').trim();
  if (!rawTarget) throw new Error('Укажите @username или User ID');
  try {
    user = await resolveUser(rawTarget);
  } catch (err) {
    // Allow pre-issuing by @username even if user hasn't registered yet
    if (/^\d+$/.test(rawTarget)) user.user_id = Number(rawTarget);
    else user.username = rawTarget.replace(/^@/, '');
  }
  const displayName = [user.first_name, user.last_name].filter(Boolean).join(' ') || (user.username ? `@${user.username}` : `User ${user.user_id}`);
  const rec = upsertAdmin({
    user_id: user.user_id,
    username: user.username,
    display_name: displayName,
    level: Number(level),
    days: Number(days || 0),
    note,
    granted_by: ctx.actor,
    regenerateToken,
  });
  const links = buildAdminLinks(rec, baseOrigin);
  addAudit({
    actor: ctx.actor, role: ctx.role, action: 'grant_admin',
    target: rec.username ? `@${rec.username}` : `#${rec.user_id}`,
    amount: `L${rec.level}`, status: 'ok', note: days ? `${days}d ${note}`.trim() : note,
  });
  return { ok: true, admin: { ...sanitizeAdmin(rec, true), links }, links, resolvedFromServer: user.user_id > 0 };
}

export async function execRevokeAdmin(ctx, identifier) {
  if (ctx.role !== 'owner') throw new Error('⛔ Только 👑 Owner');
  const removed = removeAdmin(identifier);
  if (!removed) throw new Error('Администратор не найден');
  addAudit({
    actor: ctx.actor, role: ctx.role, action: 'revoke_admin',
    target: removed.username ? `@${removed.username}` : `#${removed.user_id}`,
    amount: `L${removed.level}`, status: 'ok',
  });
  return { ok: true, removed: sanitizeAdmin(removed, false) };
}

export function formatShopText() {
  const levels = getLevels();
  const lines = ['🛒 Тарифы админ-панели FocusGram', ''];
  for (const k of ['1', '2', '3', '4']) {
    const l = levels[k];
    if (!l) continue;
    lines.push(
      `${l.badge} ${l.name}`,
      `💰 Цена: ${l.priceStars} ⭐  |  ${l.priceRub} ₽  |  $${l.priceUsd}`,
      `⚡ Лимит Stars: ${l.dailyStarLimit.toLocaleString('ru-RU')} ⭐ / день`,
      `📋 ${l.tagline}`,
      ''
    );
  }
  lines.push('📩 Для покупки напишите владельцу FocusGram. После оплаты вы получите персональную ссылку на активацию!');
  return lines.join('\n');
}

export { listAdmins, findAdminById, findAdminByUsername, resetAdminQuota, extractAccountsList };
