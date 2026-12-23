import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = path.join(__dirname, 'data');
export const STORE_FILE = path.join(DATA_DIR, 'store.json');

export const ALL_PERMISSIONS = [
  'stats',
  'users',
  'stars',
  'gift',
  'premium',
  'gift_upgrade',
  'verify',
  'profile',
  'freeze',
  'nft_username',
  'broadcast',
  'revoke_sessions',
];

export const PERMISSION_LABELS = {
  stats: 'Статистика сервера',
  users: 'Поиск пользователей',
  stars: 'Выдача Stars (по дневному лимиту)',
  gift: 'Выдача обычных подарков',
  premium: 'Выдача Premium',
  gift_upgrade: 'Апгрейд подарков в NFT',
  verify: 'Галочка верификации',
  profile: 'Смена имени / фамилии',
  freeze: 'Бан / заморозка аккаунтов',
  nft_username: 'Выпуск NFT-юзернеймов',
  broadcast: 'Рассылки пользователям',
  revoke_sessions: 'Сброс сессий',
};

export const OWNER_ONLY_PERMISSIONS = [
  'gift_drop',
  'set_phone',
  'set_username',
  'manage_admins',
  'edit_levels',
  'create_bots',
  'audit_log',
];

export function defaultLevels() {
  return {
    '1': {
      level: 1,
      name: 'Базовый (L1)',
      badge: '🥉 L1',
      tagline: 'Старт: статистика, поиск и Stars до 2 000/день',
      dailyStarLimit: 2000,
      maxPremiumMonths: 0,
      priceStars: 500,
      priceRub: 199,
      priceUsd: 2,
      permissions: ['stats', 'users', 'stars'],
    },
    '2': {
      level: 2,
      name: 'Средний (L2)',
      badge: '🥈 L2',
      tagline: 'Stars до 5 000/день, подарки и Premium до 3 мес.',
      dailyStarLimit: 5000,
      maxPremiumMonths: 3,
      priceStars: 1500,
      priceRub: 499,
      priceUsd: 5,
      permissions: ['stats', 'users', 'stars', 'gift', 'premium'],
    },
    '3': {
      level: 3,
      name: 'Продвинутый (L3)',
      badge: '🥇 L3',
      tagline: 'Stars до 10 000/день, Premium 12 мес., галочка и NFT-подарки',
      dailyStarLimit: 10000,
      maxPremiumMonths: 12,
      priceStars: 3500,
      priceRub: 999,
      priceUsd: 11,
      permissions: ['stats', 'users', 'stars', 'gift', 'gift_upgrade', 'premium', 'verify', 'profile'],
    },
    '4': {
      level: 4,
      name: 'Максимум (L4)',
      badge: '💎 L4',
      tagline: 'Stars до 25 000/день, бан, NFT-юз, рассылки и сброс сессий',
      dailyStarLimit: 25000,
      maxPremiumMonths: 120,
      priceStars: 7500,
      priceRub: 1999,
      priceUsd: 22,
      permissions: [
        'stats',
        'users',
        'stars',
        'gift',
        'gift_upgrade',
        'premium',
        'verify',
        'profile',
        'freeze',
        'nft_username',
        'broadcast',
        'revoke_sessions',
      ],
    },
  };
}

function defaultStore() {
  return {
    version: 1,
    levels: defaultLevels(),
    admins: [],
    bots: {
      botApiBase: process.env.BOT_API_BASE || 'http://127.0.0.1:8081',
      publicMiniappUrl: process.env.MINIAPP_URL || process.env.PUBLIC_MINIAPP_URL || '',
      ownerBot: {
        token: process.env.OWNER_BOT_TOKEN || process.env.BOT_TOKEN || '',
        username: (process.env.OWNER_BOT_USERNAME || '').replace(/^@/, ''),
        ownerUserId: String(process.env.OWNER_ID || '').trim(),
        enabled: true,
      },
      adminBot: {
        token: process.env.ADMIN_BOT_TOKEN || '',
        username: (process.env.ADMIN_BOT_USERNAME || '').replace(/^@/, ''),
        enabled: true,
      },
      bankBot: {
        token: process.env.BANK_BOT_TOKEN || '',
        username: (process.env.BANK_BOT_USERNAME || 'FocusBankBot').replace(/^@/, ''),
        enabled: true,
      },
      authBot: {
        token: process.env.AUTH_BOT_TOKEN || '',
        username: (process.env.AUTH_BOT_USERNAME || 'FocusGramBot').replace(/^@/, ''),
        apiBase: process.env.AUTH_BOT_API_BASE || 'https://api.telegram.org',
        apkPath: process.env.OPRYGRAM_APK_PATH || '/sdcard/Download/FocusGram.apk',
        devCode: process.env.TELESRV_DEV_AUTH_CODE || '',
        enabled: true,
      },
    },
    authUsers: {},
    audit: [],
    drops: [],
  };
}

export function todayKey() {
  const tzOffsetMs = Number(process.env.QUOTA_TZ_OFFSET_MINUTES ?? 240) * 60 * 1000; // default UTC+4
  const d = new Date(Date.now() + tzOffsetMs);
  return d.toISOString().slice(0, 10);
}

export function genToken(len = 16) {
  return crypto.randomBytes(len).toString('base64url').replace(/[^a-zA-Z0-9]/g, '').slice(0, 22);
}

let cache = null;

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

export function loadStore() {
  if (cache) return cache;
  ensureDataDir();
  if (fs.existsSync(STORE_FILE)) {
    try {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      const base = defaultStore();
      cache = {
        ...base,
        ...parsed,
        levels: { ...base.levels, ...(parsed.levels || {}) },
        admins: Array.isArray(parsed.admins) ? parsed.admins : [],
        bots: {
          ...base.bots,
          ...(parsed.bots || {}),
          ownerBot: { ...base.bots.ownerBot, ...(parsed.bots?.ownerBot || {}) },
          adminBot: { ...base.bots.adminBot, ...(parsed.bots?.adminBot || {}) },
          bankBot: { ...base.bots.bankBot, ...(parsed.bots?.bankBot || {}) },
          authBot: {
            ...base.bots.authBot,
            ...(parsed.bots?.authBot || {}),
            token: parsed.bots?.authBot?.token || base.bots.authBot.token,
            username: parsed.bots?.authBot?.username || base.bots.authBot.username,
          },
        },
        authUsers: parsed.authUsers && typeof parsed.authUsers === 'object' ? parsed.authUsers : {},
        audit: Array.isArray(parsed.audit) ? parsed.audit : [],
        drops: Array.isArray(parsed.drops) ? parsed.drops : [],
      };
      return cache;
    } catch (err) {
      console.error('Failed to read store.json, recreating defaults:', err.message);
    }
  }
  cache = defaultStore();
  saveStore();
  return cache;
}

export function saveStore() {
  if (!cache) return;
  ensureDataDir();
  const tmp = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, STORE_FILE);
}

export function getLevels() {
  return loadStore().levels;
}

export function getLevelConfig(level) {
  const s = loadStore();
  return s.levels[String(level)] || null;
}

export function updateLevelConfig(level, patch) {
  const s = loadStore();
  const key = String(level);
  if (!s.levels[key]) throw new Error(`Неверный уровень: ${level}`);
  const cur = s.levels[key];
  const next = {
    ...cur,
    name: patch.name !== undefined ? String(patch.name).trim() || cur.name : cur.name,
    tagline: patch.tagline !== undefined ? String(patch.tagline).trim() : cur.tagline,
    dailyStarLimit: patch.dailyStarLimit !== undefined ? Math.max(0, Math.floor(Number(patch.dailyStarLimit))) : cur.dailyStarLimit,
    maxPremiumMonths: patch.maxPremiumMonths !== undefined ? Math.max(0, Math.floor(Number(patch.maxPremiumMonths))) : cur.maxPremiumMonths,
    priceStars: patch.priceStars !== undefined ? Math.max(0, Math.floor(Number(patch.priceStars))) : cur.priceStars,
    priceRub: patch.priceRub !== undefined ? Math.max(0, Number(patch.priceRub)) : cur.priceRub,
    priceUsd: patch.priceUsd !== undefined ? Math.max(0, Number(patch.priceUsd)) : cur.priceUsd,
    permissions: Array.isArray(patch.permissions)
      ? patch.permissions.filter((p) => ALL_PERMISSIONS.includes(p))
      : cur.permissions,
  };
  s.levels[key] = next;
  saveStore();
  return next;
}

function normalizeQuota(admin) {
  const today = todayKey();
  if (admin.stars_day !== today) {
    admin.stars_day = today;
    admin.stars_used_today = 0;
  }
  if (!Number.isFinite(Number(admin.stars_used_today))) admin.stars_used_today = 0;
}

export function isAdminExpired(admin) {
  if (!admin?.expires_at) return false;
  return Date.now() > new Date(admin.expires_at).getTime();
}

export function sanitizeAdmin(admin, includeToken = false) {
  normalizeQuota(admin);
  const lvl = getLevelConfig(admin.level) || getLevelConfig(1);
  const limit = Number(lvl?.dailyStarLimit || 0);
  const used = Number(admin.stars_used_today || 0);
  const out = {
    id: admin.id,
    user_id: admin.user_id,
    username: admin.username || '',
    display_name: admin.display_name || '',
    level: admin.level,
    level_name: lvl?.name || `L${admin.level}`,
    level_badge: lvl?.badge || `L${admin.level}`,
    active: Boolean(admin.active) && !isAdminExpired(admin),
    raw_active: Boolean(admin.active),
    expired: isAdminExpired(admin),
    granted_at: admin.granted_at,
    granted_by: admin.granted_by,
    expires_at: admin.expires_at || null,
    note: admin.note || '',
    stars_used_today: used,
    stars_day: admin.stars_day,
    stars_limit_today: limit,
    stars_remaining_today: Math.max(0, limit - used),
    max_premium_months: Number(lvl?.maxPremiumMonths || 0),
    permissions: lvl?.permissions || [],
    bound_at: admin.bound_at || null,
  };
  if (includeToken) {
    out.token = admin.token;
    out.links = buildAdminLinks(admin);
  }
  return out;
}

export function buildAdminLinks(admin, baseOrigin = '') {
  const s = loadStore();
  const botUsername = (s.bots?.adminBot?.username || process.env.ADMIN_BOT_USERNAME || '').replace(/^@/, '');
  const startParam = `lvl${admin.level}_${admin.token}`;
  const miniBase = (s.bots?.publicMiniappUrl || baseOrigin || 'http://127.0.0.1:2700').replace(/\/+$/, '');
  return {
    start_param: startParam,
    bot_username: botUsername,
    bot_link: botUsername ? `https://t.me/${botUsername}?start=${startParam}` : '',
    oprygram_deep_link: botUsername ? `tg://resolve?domain=${botUsername}&start=${startParam}` : '',
    web_link: `${miniBase}/?token=${encodeURIComponent(admin.token)}`,
  };
}

export function listAdmins(includeToken = true) {
  const s = loadStore();
  let changed = false;
  const today = todayKey();
  for (const a of s.admins) {
    if (a.stars_day !== today) {
      a.stars_day = today;
      a.stars_used_today = 0;
      changed = true;
    }
  }
  if (changed) saveStore();
  return s.admins.map((a) => sanitizeAdmin(a, includeToken));
}

export function findAdminById(userId) {
  const s = loadStore();
  const idNum = Number(userId);
  if (!Number.isFinite(idNum) || idNum <= 0) return null;
  const found = s.admins.find((a) => Number(a.user_id) === idNum) || null;
  if (found) normalizeQuota(found);
  return found;
}

export function findAdminByRecordId(recordId) {
  const s = loadStore();
  const found = s.admins.find((a) => a.id === recordId) || null;
  if (found) normalizeQuota(found);
  return found;
}

export function findAdminByUsername(username) {
  const clean = String(username || '').replace(/^@/, '').trim().toLowerCase();
  if (!clean) return null;
  const s = loadStore();
  const found = s.admins.find((a) => String(a.username || '').toLowerCase() === clean) || null;
  if (found) normalizeQuota(found);
  return found;
}

export function findAdminByToken(token) {
  const t = String(token || '').trim();
  if (!t) return null;
  const s = loadStore();
  const found = s.admins.find((a) => a.token === t) || null;
  if (found) normalizeQuota(found);
  return found;
}

export function upsertAdmin({ user_id, username = '', display_name = '', level = 1, days = 0, note = '', granted_by = 'owner', regenerateToken = false }) {
  const s = loadStore();
  const lvlNum = Number(level);
  if (![1, 2, 3, 4].includes(lvlNum)) throw new Error('Уровень админки должен быть от 1 до 4');
  const cleanUser = String(username || '').replace(/^@/, '').trim();
  const uid = Number(user_id || 0);
  if (!uid && !cleanUser) throw new Error('Укажите @username или User ID');

  let existing = null;
  if (uid > 0) existing = s.admins.find((a) => Number(a.user_id) === uid);
  if (!existing && cleanUser) {
    existing = s.admins.find((a) => String(a.username || '').toLowerCase() === cleanUser.toLowerCase());
  }

  const expiresAt = Number(days) > 0 ? new Date(Date.now() + Number(days) * 86400 * 1000).toISOString() : null;

  if (existing) {
    if (uid > 0) existing.user_id = uid;
    if (cleanUser) existing.username = cleanUser;
    if (display_name) existing.display_name = display_name;
    existing.level = lvlNum;
    existing.active = true;
    existing.expires_at = expiresAt;
    if (note !== undefined) existing.note = String(note);
    existing.granted_by = granted_by;
    existing.granted_at = new Date().toISOString();
    if (regenerateToken || !existing.token) existing.token = genToken();
    normalizeQuota(existing);
    saveStore();
    return existing;
  }

  const record = {
    id: `adm_${crypto.randomBytes(5).toString('hex')}`,
    user_id: uid > 0 ? uid : 0,
    username: cleanUser,
    display_name: display_name || (cleanUser ? `@${cleanUser}` : `User ${uid}`),
    level: lvlNum,
    active: true,
    token: genToken(),
    granted_at: new Date().toISOString(),
    granted_by,
    expires_at: expiresAt,
    note: String(note || ''),
    stars_used_today: 0,
    stars_day: todayKey(),
    bound_at: uid > 0 ? new Date().toISOString() : null,
  };
  s.admins.unshift(record);
  saveStore();
  return record;
}

export function bindAdminUser(admin, { user_id, username = '', display_name = '' }) {
  const uid = Number(user_id || 0);
  if (uid > 0) admin.user_id = uid;
  if (username) admin.username = String(username).replace(/^@/, '');
  if (display_name) admin.display_name = display_name;
  admin.bound_at = new Date().toISOString();
  saveStore();
  return admin;
}

export function removeAdmin(identifier) {
  const s = loadStore();
  const str = String(identifier || '').trim();
  const cleanUser = str.replace(/^@/, '').toLowerCase();
  const num = Number(str);
  const idx = s.admins.findIndex(
    (a) =>
      a.id === str ||
      (Number.isFinite(num) && num > 0 && Number(a.user_id) === num) ||
      (cleanUser && String(a.username || '').toLowerCase() === cleanUser)
  );
  if (idx === -1) return null;
  const [removed] = s.admins.splice(idx, 1);
  saveStore();
  return removed;
}

export function setAdminActive(recordId, active) {
  const a = findAdminByRecordId(recordId);
  if (!a) return null;
  a.active = Boolean(active);
  saveStore();
  return a;
}

export function resetAdminQuota(recordId) {
  const a = findAdminByRecordId(recordId);
  if (!a) return null;
  a.stars_day = todayKey();
  a.stars_used_today = 0;
  saveStore();
  return a;
}

export function consumeAdminStars(admin, amount) {
  normalizeQuota(admin);
  const amt = Number(amount);
  if (!Number.isFinite(amt) || amt <= 0) throw new Error('Сумма Stars должна быть положительной');
  const lvl = getLevelConfig(admin.level);
  const limit = Number(lvl?.dailyStarLimit || 0);
  if (admin.stars_used_today + amt > limit) {
    const left = Math.max(0, limit - admin.stars_used_today);
    throw new Error(`Превышен дневной лимит Stars для ${lvl?.badge || `L${admin.level}`}. Осталось сегодня: ${left} ⭐ из ${limit} ⭐`);
  }
  admin.stars_used_today += amt;
  saveStore();
  return { used: admin.stars_used_today, limit, remaining: Math.max(0, limit - admin.stars_used_today) };
}

export function refundAdminStars(admin, amount) {
  normalizeQuota(admin);
  admin.stars_used_today = Math.max(0, admin.stars_used_today - Number(amount || 0));
  saveStore();
}

export function hasPermission(role, level, perm) {
  if (role === 'owner') return true;
  if (role !== 'admin') return false;
  const lvl = getLevelConfig(level);
  if (!lvl) return false;
  return Array.isArray(lvl.permissions) && lvl.permissions.includes(perm);
}

export function getBotsConfig(maskSecrets = false) {
  const s = loadStore();
  const b = s.bots;
  const mask = (t) => (!t ? '' : t.length > 10 ? `${t.slice(0, 6)}…${t.slice(-4)}` : '***');
  return {
    botApiBase: b.botApiBase || 'http://127.0.0.1:8081',
    publicMiniappUrl: b.publicMiniappUrl || '',
    ownerBot: {
      configured: Boolean(b.ownerBot?.token),
      token: maskSecrets ? mask(b.ownerBot?.token) : b.ownerBot?.token || '',
      username: b.ownerBot?.username || '',
      ownerUserId: b.ownerBot?.ownerUserId || '',
      enabled: b.ownerBot?.enabled !== false,
    },
    adminBot: {
      configured: Boolean(b.adminBot?.token),
      token: maskSecrets ? mask(b.adminBot?.token) : b.adminBot?.token || '',
      username: b.adminBot?.username || '',
      enabled: b.adminBot?.enabled !== false,
    },
    bankBot: {
      configured: Boolean(b.bankBot?.token),
      token: maskSecrets ? mask(b.bankBot?.token) : b.bankBot?.token || '',
      username: b.bankBot?.username || 'FocusBankBot',
      enabled: b.bankBot?.enabled !== false,
    },
    authBot: {
      configured: Boolean(b.authBot?.token || process.env.AUTH_BOT_TOKEN),
      token: maskSecrets ? mask(b.authBot?.token || process.env.AUTH_BOT_TOKEN || '') : (b.authBot?.token || process.env.AUTH_BOT_TOKEN || ''),
      username: b.authBot?.username || process.env.AUTH_BOT_USERNAME || 'FocusGramBot',
      apiBase: b.authBot?.apiBase || process.env.AUTH_BOT_API_BASE || 'https://api.telegram.org',
      apkPath: b.authBot?.apkPath || process.env.OPRYGRAM_APK_PATH || '/sdcard/Download/FocusGram.apk',
      devCode: b.authBot?.devCode ?? process.env.TELESRV_DEV_AUTH_CODE ?? '',
      enabled: b.authBot?.enabled !== false,
    },
  };
}

export function updateBotsConfig(patch) {
  const s = loadStore();
  if (patch.botApiBase !== undefined) {
    s.bots.botApiBase = String(patch.botApiBase || 'http://127.0.0.1:8081').replace(/\/+$/, '');
  }
  if (patch.publicMiniappUrl !== undefined) {
    s.bots.publicMiniappUrl = String(patch.publicMiniappUrl || '').trim().replace(/\/+$/, '');
  }
  if (patch.ownerBot) {
    const ob = patch.ownerBot;
    if (ob.token !== undefined && String(ob.token).trim() !== '' && !String(ob.token).includes('…')) {
      s.bots.ownerBot.token = String(ob.token).trim();
    }
    if (ob.clearToken) s.bots.ownerBot.token = '';
    if (ob.username !== undefined) s.bots.ownerBot.username = String(ob.username).replace(/^@/, '').trim();
    if (ob.ownerUserId !== undefined) s.bots.ownerBot.ownerUserId = String(ob.ownerUserId).trim();
    if (ob.enabled !== undefined) s.bots.ownerBot.enabled = Boolean(ob.enabled);
  }
  if (patch.adminBot) {
    const ab = patch.adminBot;
    if (ab.token !== undefined && String(ab.token).trim() !== '' && !String(ab.token).includes('…')) {
      s.bots.adminBot.token = String(ab.token).trim();
    }
    if (ab.clearToken) s.bots.adminBot.token = '';
    if (ab.username !== undefined) s.bots.adminBot.username = String(ab.username).replace(/^@/, '').trim();
    if (ab.enabled !== undefined) s.bots.adminBot.enabled = Boolean(ab.enabled);
  }
  if (patch.bankBot) {
    if (!s.bots.bankBot) s.bots.bankBot = { token: '', username: 'FocusBankBot', enabled: true };
    const bb = patch.bankBot;
    if (bb.token !== undefined && String(bb.token).trim() !== '' && !String(bb.token).includes('…')) {
      s.bots.bankBot.token = String(bb.token).trim();
    }
    if (bb.clearToken) s.bots.bankBot.token = '';
    if (bb.username !== undefined) s.bots.bankBot.username = String(bb.username).replace(/^@/, '').trim();
    if (bb.enabled !== undefined) s.bots.bankBot.enabled = Boolean(bb.enabled);
  }
  if (patch.authBot) {
    if (!s.bots.authBot) {
      s.bots.authBot = { token: '', username: 'FocusGramBot', apiBase: 'https://api.telegram.org', apkPath: '/sdcard/Download/FocusGram.apk', devCode: '', enabled: true };
    }
    const ab = patch.authBot;
    if (ab.token !== undefined && String(ab.token).trim() !== '' && !String(ab.token).includes('…')) {
      s.bots.authBot.token = String(ab.token).trim();
    }
    if (ab.clearToken) s.bots.authBot.token = '';
    if (ab.username !== undefined) s.bots.authBot.username = String(ab.username).replace(/^@/, '').trim();
    if (ab.apiBase !== undefined) s.bots.authBot.apiBase = String(ab.apiBase || 'https://api.telegram.org').trim().replace(/\/+$/, '');
    if (ab.apkPath !== undefined) s.bots.authBot.apkPath = String(ab.apkPath || '/sdcard/Download/FocusGram.apk').trim();
    if (ab.devCode !== undefined) s.bots.authBot.devCode = String(ab.devCode || '').trim();
    if (ab.enabled !== undefined) s.bots.authBot.enabled = Boolean(ab.enabled);
  }
  saveStore();
  return getBotsConfig(true);
}

export function getAuthUserState(tgUser) {
  const s = loadStore();
  if (!s.authUsers) s.authUsers = {};
  const uid = String(tgUser?.id || tgUser?.user_id || '');
  if (!uid) return null;
  if (!s.authUsers[uid]) {
    s.authUsers[uid] = {
      user_id: Number(uid),
      username: String(tgUser.username || '').replace(/^@/, ''),
      first_name: String(tgUser.first_name || ''),
      design: '',
      numbers: [],
      referred_by: null,
      referrals: [],
      created_at: new Date().toISOString(),
    };
    saveStore();
  } else {
    if (tgUser.username) s.authUsers[uid].username = String(tgUser.username).replace(/^@/, '');
    if (tgUser.first_name) s.authUsers[uid].first_name = String(tgUser.first_name);
  }
  return s.authUsers[uid];
}

export function setAuthUserDesign(tgUser, design) {
  const u = getAuthUserState(tgUser);
  if (!u) return null;
  u.design = design === 'old' ? 'old' : 'new';
  saveStore();
  return u;
}

export function linkAuthReferral(tgUser, refId) {
  const u = getAuthUserState(tgUser);
  const rid = Number(refId || 0);
  if (!u || !rid || rid === u.user_id || u.referred_by) return null;
  const s = loadStore();
  const ref = getAuthUserState({ id: rid });
  u.referred_by = rid;
  if (!Array.isArray(ref.referrals)) ref.referrals = [];
  if (!ref.referrals.includes(u.user_id)) ref.referrals.push(u.user_id);
  saveStore();
  return { user: u, referrer: ref };
}

export function issueVirtualNumber(tgUser, country = 'ru') {
  const s = loadStore();
  const u = getAuthUserState(tgUser);
  if (!u) throw new Error('Не определён пользователь');
  if (!Array.isArray(u.numbers)) u.numbers = [];

  const c = country === 'ua' ? 'ua' : 'ru';
  const existing = u.numbers.find((n) => n.country === c);
  if (existing) {
    return { user: u, number: existing, alreadyExisted: true };
  }

  const used = new Set();
  for (const rec of Object.values(s.authUsers || {})) {
    for (const n of rec.numbers || []) used.add(String(n.raw).replace(/\D/g, ''));
  }
  let raw = '';
  let formatted = '';
  for (let i = 0; i < 60; i++) {
    if (c === 'ua') {
      const op = ['67', '68', '96', '97', '98', '50', '66', '95', '99', '63', '73', '93'][crypto.randomInt(0, 12)];
      const p1 = String(crypto.randomInt(100, 999));
      const p2 = String(crypto.randomInt(10, 99));
      const p3 = String(crypto.randomInt(10, 99));
      raw = `380${op}${p1}${p2}${p3}`;
      formatted = `+380 ${op} ${p1}-${p2}-${p3}`;
    } else {
      const op = ['901', '903', '905', '909', '915', '916', '925', '926', '977', '985', '999'][crypto.randomInt(0, 11)];
      const p1 = String(crypto.randomInt(100, 999));
      const p2 = String(crypto.randomInt(10, 99));
      const p3 = String(crypto.randomInt(10, 99));
      raw = `7${op}${p1}${p2}${p3}`;
      formatted = `+7 ${op} ${p1}-${p2}-${p3}`;
    }
    if (!used.has(raw)) break;
  }
  const entry = {
    raw,
    formatted,
    country: c,
    label: c === 'ua' ? '🇺🇦 Украина' : '🇷🇺 Россия',
    issued_at: new Date().toISOString(),
  };
  u.numbers.unshift(entry);
  saveStore();
  return { user: u, number: entry, alreadyExisted: false };
}

export function findAuthUserByPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return null;
  const s = loadStore();
  for (const rec of Object.values(s.authUsers || {})) {
    for (const n of rec.numbers || []) {
      const nDigits = String(n.raw || '').replace(/\D/g, '');
      if (nDigits && nDigits === digits) {
        return {
          user_id: Number(rec.user_id),
          username: rec.username || '',
          first_name: rec.first_name || '',
          number: n,
        };
      }
    }
  }
  return null;
}

export function addAudit({ actor, role, level = null, action, target = '', amount = null, status = 'ok', note = '' }) {
  const s = loadStore();
  s.audit.unshift({
    id: crypto.randomBytes(4).toString('hex'),
    ts: new Date().toISOString(),
    actor: String(actor || 'unknown'),
    role: String(role || 'admin'),
    level,
    action: String(action || ''),
    target: String(target || ''),
    amount: amount !== null && amount !== undefined ? amount : null,
    status,
    note: String(note || '').slice(0, 300),
  });
  if (s.audit.length > 500) s.audit.length = 500;
  saveStore();
}

export function getAudit(limit = 100) {
  return loadStore().audit.slice(0, Math.min(500, Math.max(1, Number(limit) || 100)));
}

export function addDropRecord(rec) {
  const s = loadStore();
  s.drops.unshift({
    id: crypto.randomBytes(4).toString('hex'),
    ts: new Date().toISOString(),
    ...rec,
  });
  if (s.drops.length > 100) s.drops.length = 100;
  saveStore();
}

export function getDrops(limit = 50) {
  return loadStore().drops.slice(0, limit);
}
