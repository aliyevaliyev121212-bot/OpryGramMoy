import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { DATA_DIR, addAudit } from './store.mjs';
import { callUpstream, cmdId, resolveUser } from './upstream.mjs';

const BANK_FILE = path.join(DATA_DIR, 'opryup-bank.json');
const INDEX_PATHS = [
  path.join(DATA_DIR, 'telegram-gifts-index.json'),
  '/sdcard/Download/oprygram-packs/telegram-gifts-index.json',
  path.join(os.homedir(), 'storage/downloads/oprygram-packs/telegram-gifts-index.json'),
];

let giftsIndexCache = null;
function loadGiftsIndexMap() {
  if (giftsIndexCache) return giftsIndexCache;
  giftsIndexCache = new Map();
  for (const p of INDEX_PATHS) {
    try {
      if (!fs.existsSync(p)) continue;
      const arr = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (Array.isArray(arr)) {
        for (const item of arr) {
          if (item?.slug) giftsIndexCache.set(String(item.slug), item);
        }
        break;
      }
    } catch {}
  }
  return giftsIndexCache;
}

function defaultPromos() {
  return {
    WELCOME: { code: 'WELCOME', stars: 250, maxUses: 1000, usedBy: [], active: true, created_at: new Date().toISOString() },
    FOCUSGRAM: { code: 'FOCUSGRAM', stars: 500, maxUses: 500, usedBy: [], active: true, created_at: new Date().toISOString() },
      OPRYGRAM: { code: 'OPRYGRAM', stars: 500, maxUses: 500, usedBy: [], active: true, created_at: new Date().toISOString() },
  };
}

function defaultBank() {
  return {
    version: 2,
    config: {
      enabled: true,
      bankUsername: 'FocusBank',
      bankUserId: 0,
      autoWithdrawMaxStars: 5000,
      withdrawFeePercent: 0,
      opryupUrl: '/opryup/',
    },
    wallets: {},
    giftMap: [],
    deposits: [],
    withdrawals: [],
    promos: defaultPromos(),
    referrals: {},
    logs: [],
  };
}

let bank = null;

function ensureDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
}

export function loadBank() {
  if (bank) return bank;
  ensureDir();
  if (fs.existsSync(BANK_FILE)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(BANK_FILE, 'utf8'));
      const base = defaultBank();
      bank = {
        ...base,
        ...parsed,
        config: { ...base.config, ...(parsed.config || {}) },
        wallets: parsed.wallets && typeof parsed.wallets === 'object' ? parsed.wallets : {},
        giftMap: Array.isArray(parsed.giftMap) ? parsed.giftMap : [],
        deposits: Array.isArray(parsed.deposits) ? parsed.deposits : [],
        withdrawals: Array.isArray(parsed.withdrawals) ? parsed.withdrawals : [],
        promos: parsed.promos && typeof parsed.promos === 'object' ? parsed.promos : defaultPromos(),
        referrals: parsed.referrals && typeof parsed.referrals === 'object' ? parsed.referrals : {},
        logs: Array.isArray(parsed.logs) ? parsed.logs : [],
      };
      return bank;
    } catch (err) {
      console.error('Failed to read opryup-bank.json:', err.message);
    }
  }
  bank = defaultBank();
  saveBank();
  return bank;
}

export function saveBank() {
  if (!bank) return;
  ensureDir();
  const tmp = `${BANK_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(bank, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, BANK_FILE);
}

export function addBankLog({ type, actor = '', user_id = 0, username = '', amount = null, gift = '', status = 'ok', note = '' }) {
  const b = loadBank();
  b.logs.unshift({
    id: crypto.randomBytes(4).toString('hex'),
    ts: new Date().toISOString(),
    type,
    actor,
    user_id,
    username,
    amount,
    gift,
    status,
    note: String(note || '').slice(0, 300),
  });
  if (b.logs.length > 500) b.logs.length = 500;
  saveBank();
}

export function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function getOrCreateWallet(user) {
  const b = loadBank();
  const key = String(user.user_id);
  if (!b.wallets[key]) {
    b.wallets[key] = {
      user_id: Number(user.user_id),
      username: String(user.username || '').replace(/^@/, ''),
      display_name: [user.first_name, user.last_name].filter(Boolean).join(' ') || (user.username ? `@${user.username}` : `User ${user.user_id}`),
      stars_balance: 0,
      inventory: [],
      total_deposited_stars: 0,
      total_withdrawn_stars: 0,
      updated_at: new Date().toISOString(),
    };
    saveBank();
  } else {
    if (user.username) b.wallets[key].username = String(user.username).replace(/^@/, '');
    if (user.first_name || user.last_name) {
      b.wallets[key].display_name = [user.first_name, user.last_name].filter(Boolean).join(' ');
    }
  }
  return b.wallets[key];
}

export function getBankStatusPublic() {
  const b = loadBank();
  return {
    ok: true,
    enabled: Boolean(b.config.enabled),
    bankUsername: b.config.bankUsername || 'FocusBank',
    bankUserId: Number(b.config.bankUserId || 0),
    autoWithdrawMaxStars: Number(b.config.autoWithdrawMaxStars || 0),
    withdrawFeePercent: Number(b.config.withdrawFeePercent || 0),
    opryupUrl: b.config.opryupUrl,
    catalogCount: b.giftMap.length,
    pendingDeposits: b.deposits.filter((d) => d.status === 'pending').length,
    pendingWithdrawals: b.withdrawals.filter((w) => w.status === 'pending').length,
  };
}

export function getBankAdminOverview() {
  const b = loadBank();
  return {
    config: b.config,
    stats: {
      walletsCount: Object.keys(b.wallets).length,
      catalogCount: b.giftMap.length,
      pendingDeposits: b.deposits.filter((d) => d.status === 'pending').length,
      pendingWithdrawals: b.withdrawals.filter((w) => w.status === 'pending').length,
      totalDepositedStars: Object.values(b.wallets).reduce((s, w) => s + Number(w.total_deposited_stars || 0), 0),
      totalWithdrawnStars: Object.values(b.wallets).reduce((s, w) => s + Number(w.total_withdrawn_stars || 0), 0),
    },
    deposits: b.deposits.slice(0, 60),
    withdrawals: b.withdrawals.slice(0, 60),
    giftMap: b.giftMap.slice(0, 200),
    promos: Object.values(b.promos || {}).map((p) => ({
      code: p.code,
      stars: p.stars,
      maxUses: p.maxUses,
      usedCount: Array.isArray(p.usedBy) ? p.usedBy.length : 0,
      active: Boolean(p.active),
    })),
    logs: b.logs.slice(0, 120),
  };
}

export async function updateBankConfig(patch, actor = 'owner') {
  const b = loadBank();
  if (patch.enabled !== undefined) b.config.enabled = Boolean(patch.enabled);
  if (patch.bankUsername !== undefined) {
    const clean = String(patch.bankUsername || 'FocusBank').replace(/^@/, '').trim();
    b.config.bankUsername = clean;
    try {
      const u = await resolveUser(`@${clean}`);
      b.config.bankUserId = u.user_id;
    } catch {
      // Keep bankUserId editable manually if @FocusBank isn't created yet
    }
  }
  if (patch.bankUserId !== undefined) b.config.bankUserId = Number(patch.bankUserId || 0);
  if (patch.autoWithdrawMaxStars !== undefined) b.config.autoWithdrawMaxStars = Math.max(0, Math.floor(Number(patch.autoWithdrawMaxStars)));
  if (patch.withdrawFeePercent !== undefined) b.config.withdrawFeePercent = Math.min(50, Math.max(0, Number(patch.withdrawFeePercent)));
  if (patch.opryupUrl !== undefined) b.config.opryupUrl = String(patch.opryupUrl || '').trim();
  saveBank();
  addBankLog({ type: 'config_update', actor, status: 'ok', note: `bank=@${b.config.bankUsername} (#${b.config.bankUserId}) autoMax=${b.config.autoWithdrawMaxStars}` });
  return b.config;
}

export async function syncGiftCatalogFromServer(actor = 'owner') {
  const r = await callUpstream('GET', '/api/star-gift-catalog');
  if (!r.ok) throw new Error(r.data?.error || `HTTP ${r.status}`);
  const list = r.data?.rows || r.data?.items || r.data?.gifts || (Array.isArray(r.data) ? r.data : []);
  const idxMap = loadGiftsIndexMap();
  const b = loadBank();
  b.giftMap = list.map((g) => {
    const id = Number(g.GiftID ?? g.gift_id ?? g.id);
    const title = String(g.Title ?? g.title ?? `Gift ${id}`);
    const slug = slugify(title);
    const meta = idxMap.get(slug);
    const stars = Number(g.Stars ?? g.stars ?? meta?.stars ?? 0);
    const convertStars = Number(g.ConvertStars ?? g.convert_stars ?? meta?.convert_stars ?? Math.floor(stars * 0.85));
    const enabled = Boolean(g.Enabled ?? g.enabled ?? true);
    return {
      gift_id: id,
      title,
      slug,
      stars,
      convert_stars: convertStars,
      enabled,
      limited: Boolean(g.Limited ?? g.limited ?? meta?.limited ?? false),
      upgrade_stars: Number(g.UpgradeStars ?? g.upgrade_stars ?? meta?.upgrade_stars ?? 0),
    };
  });
  saveBank();
  addBankLog({ type: 'catalog_sync', actor, amount: b.giftMap.length, status: 'ok', note: `Синхронизировано ${b.giftMap.length} подарков` });
  return b.giftMap;
}

export async function getActiveGiftCatalog() {
  const b = loadBank();
  if (b.giftMap.length > 0) return b.giftMap;
  try {
    return await syncGiftCatalogFromServer('auto');
  } catch {
    return [];
  }
}

function findMappedGift(giftRef) {
  const b = loadBank();
  const raw = String(giftRef || '').trim();
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0) {
    const byId = b.giftMap.find((g) => Number(g.gift_id) === num);
    if (byId) return byId;
  }
  const s = slugify(raw);
  return (
    b.giftMap.find((g) => g.slug === s) ||
    b.giftMap.find((g) => g.slug.includes(s) || s.includes(g.slug)) ||
    null
  );
}

export async function authCasinoUser(target) {
  const user = await resolveUser(target);
  const wallet = getOrCreateWallet(user);
  addBankLog({ type: 'casino_auth', actor: user.username ? `@${user.username}` : `#${user.user_id}`, user_id: user.user_id, username: user.username, status: 'ok' });
  return { ok: true, user, wallet, bank: getBankStatusPublic() };
}

export function getCasinoUserState(userId) {
  const b = loadBank();
  const key = String(userId);
  const wallet = b.wallets[key] || null;
  const uidNum = Number(userId);
  return {
    ok: true,
    wallet,
    deposits: b.deposits.filter((d) => Number(d.user_id) === uidNum).slice(0, 20),
    withdrawals: b.withdrawals.filter((w) => Number(w.user_id) === uidNum).slice(0, 20),
    bank: getBankStatusPublic(),
  };
}

function genCode() {
  return `OPR-${crypto.randomInt(1000, 9999)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

export async function createGiftDeposit({ target, gift_ref, amount_stars = 0, mode = 'gift', note = '' }) {
  const b = loadBank();
  if (!b.config.enabled) throw new Error('Мост OpryUp временно отключён');
  const user = await resolveUser(target);
  getOrCreateWallet(user);
  if (mode === 'gift') await getActiveGiftCatalog();
  const mapped = mode === 'gift' ? findMappedGift(gift_ref) : null;
  const starsVal = mode === 'stars'
    ? Math.max(1, Math.floor(Number(amount_stars || 0)))
    : Math.max(1, Math.floor(Number(mapped?.stars || amount_stars || 0)));

  const rec = {
    id: `dep_${crypto.randomBytes(5).toString('hex')}`,
    code: genCode(),
    mode: mode === 'stars' ? 'stars' : 'gift',
    user_id: user.user_id,
    username: user.username || '',
    gift_id: mapped?.gift_id || (Number(gift_ref) > 0 ? Number(gift_ref) : 0),
    gift_title: mapped?.title || String(gift_ref || (mode === 'stars' ? 'Stars' : 'Gift')),
    gift_slug: mapped?.slug || slugify(gift_ref),
    stars_value: starsVal,
    status: 'pending',
    note: String(note || ''),
    created_at: new Date().toISOString(),
    resolved_at: null,
    resolved_by: '',
  };
  b.deposits.unshift(rec);
  if (b.deposits.length > 300) b.deposits.length = 300;
  saveBank();

  addBankLog({
    type: 'deposit_request',
    actor: user.username ? `@${user.username}` : `#${user.user_id}`,
    user_id: user.user_id,
    username: user.username,
    amount: starsVal,
    gift: rec.gift_title,
    status: 'pending',
    note: `code=${rec.code} -> @${b.config.bankUsername}`,
  });

  return {
    ok: true,
    deposit: rec,
    instruction: `Отправьте ${rec.mode === 'gift' ? `подарок «${rec.gift_title}»` : `${starsVal} ⭐`} аккаунту @${b.config.bankUsername} в FocusGram с подписью: ${rec.code}`,
  };
}

export function confirmDeposit(depositId, { creditAs = 'stars', actor = 'owner', customStars = null } = {}) {
  const b = loadBank();
  const dep = b.deposits.find((d) => d.id === depositId);
  if (!dep) throw new Error('Депозит не найден');
  if (dep.status !== 'pending') throw new Error('Депозит уже обработан');

  const wallet = getOrCreateWallet({ user_id: dep.user_id, username: dep.username });
  const creditStars = customStars !== null && Number(customStars) > 0 ? Math.floor(Number(customStars)) : Number(dep.stars_value || 0);

  if (creditAs === 'gift' && dep.mode === 'gift') {
    wallet.inventory.unshift({
      uid: `inv_${crypto.randomBytes(4).toString('hex')}`,
      gift_id: dep.gift_id,
      title: dep.gift_title,
      slug: dep.gift_slug,
      stars_value: creditStars,
      from: 'deposit',
      at: new Date().toISOString(),
    });
  } else {
    wallet.stars_balance += creditStars;
  }
  wallet.total_deposited_stars += creditStars;
  wallet.updated_at = new Date().toISOString();

  dep.status = 'confirmed';
  dep.stars_value = creditStars;
  dep.credit_as = creditAs;
  dep.resolved_at = new Date().toISOString();
  dep.resolved_by = actor;
  saveBank();

  addBankLog({
    type: 'deposit_confirmed',
    actor,
    user_id: dep.user_id,
    username: dep.username,
    amount: creditStars,
    gift: dep.gift_title,
    status: 'ok',
    note: `${dep.code} (${creditAs})`,
  });
  addAudit({
    actor, role: 'owner', action: 'opryup_deposit_confirm',
    target: dep.username ? `@${dep.username} (#${dep.user_id})` : `#${dep.user_id}`,
    amount: `${creditStars}⭐`, status: 'ok', note: `${dep.code} ${dep.gift_title}`,
  });

  return { ok: true, deposit: dep, wallet };
}

export function rejectDeposit(depositId, reason = '', actor = 'owner') {
  const b = loadBank();
  const dep = b.deposits.find((d) => d.id === depositId);
  if (!dep) throw new Error('Депозит не найден');
  if (dep.status !== 'pending') throw new Error('Депозит уже обработан');
  dep.status = 'rejected';
  dep.note = reason || 'Отклонено владельцем';
  dep.resolved_at = new Date().toISOString();
  dep.resolved_by = actor;
  saveBank();
  addBankLog({ type: 'deposit_rejected', actor, user_id: dep.user_id, username: dep.username, amount: dep.stars_value, gift: dep.gift_title, status: 'rejected', note: dep.note });
  return { ok: true, deposit: dep };
}

async function deliverWithdrawal(w, actor) {
  if (w.mode === 'stars') {
    const r = await callUpstream('POST', '/api/actions/grant-stars', {
      command_id: cmdId('opryws'),
      reason: `OpryUp FocusBank withdraw ${w.id}`,
      confirm: true,
      user_id: Number(w.user_id),
      amount: Number(w.net_stars),
    });
    if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
    return r.data;
  }

  // Gift withdrawal
  const gid = Number(w.gift_id || 0);
  if (!gid) throw new Error(`Подарок «${w.gift_title}» не сопоставлен с gift_id в каталоге FocusGram. Сначала нажмите «Синхр. каталог».`);
  const r = await callUpstream('POST', '/api/actions/give-star-gift', {
    command_id: cmdId('oprywg'),
    reason: `OpryUp FocusBank gift withdraw ${w.id}`,
    confirm: true,
    user_id: Number(w.user_id),
    gift_id: gid,
    message: `🎰 Вывод из OpryUp (@${loadBank().config.bankUsername})`,
    hide_name: false,
    upgrade: Boolean(w.upgrade),
  });
  if (!r.ok) throw new Error(r.data?.error || r.data?.message || `HTTP ${r.status}`);
  return r.data;
}

export async function requestWithdrawal({ target, mode = 'gift', gift_ref = '', inv_uid = '', amount_stars = 0, upgrade = false, deduct_wallet = true }) {
  const b = loadBank();
  if (!b.config.enabled) throw new Error('Мост OpryUp временно отключён');
  const user = await resolveUser(target);
  const wallet = getOrCreateWallet(user);

  if (mode === 'gift') await getActiveGiftCatalog();
  let invItem = null;
  if (mode === 'gift' && inv_uid) {
    invItem = wallet.inventory.find((it) => it.uid === inv_uid) || null;
    if (!invItem) throw new Error('Подарок не найден в вашем инвентаре');
  }
  const mapped = mode === 'gift' ? findMappedGift(invItem ? (invItem.gift_id || invItem.slug || invItem.title) : gift_ref) : null;
  const grossStars = mode === 'stars'
    ? Math.floor(Number(amount_stars || 0))
    : Math.floor(Number(mapped?.stars || invItem?.stars_value || amount_stars || 0));
  if (!Number.isFinite(grossStars) || grossStars <= 0) throw new Error('Неверная сумма или подарок не найден в каталоге FocusGram');

  const feePct = Number(b.config.withdrawFeePercent || 0);
  const feeStars = Math.floor((grossStars * feePct) / 100);
  const netStars = Math.max(1, grossStars - feeStars);

  if (deduct_wallet) {
    if (mode === 'gift') {
      const idx = invItem
        ? wallet.inventory.findIndex((it) => it.uid === invItem.uid)
        : wallet.inventory.findIndex((it) => it.slug === mapped?.slug || Number(it.gift_id) === Number(mapped?.gift_id));
      if (idx >= 0) {
        wallet.inventory.splice(idx, 1);
      } else if (wallet.stars_balance >= grossStars) {
        wallet.stars_balance -= grossStars;
      } else {
        throw new Error(`Недостаточно средств на балансе OpryUp (нужно ${grossStars} ⭐, есть ${wallet.stars_balance} ⭐)`);
      }
    } else {
      if (wallet.stars_balance < grossStars) {
        throw new Error(`Недостаточно Stars на балансе OpryUp (нужно ${grossStars} ⭐, есть ${wallet.stars_balance} ⭐)`);
      }
      wallet.stars_balance -= grossStars;
    }
    wallet.updated_at = new Date().toISOString();
  }

  const w = {
    id: `wdr_${crypto.randomBytes(5).toString('hex')}`,
    mode: mode === 'stars' ? 'stars' : 'gift',
    user_id: user.user_id,
    username: user.username || '',
    gift_id: mapped?.gift_id || (Number(gift_ref) > 0 ? Number(gift_ref) : 0),
    gift_title: mapped?.title || String(gift_ref || 'Stars'),
    gift_slug: mapped?.slug || slugify(gift_ref),
    upgrade: Boolean(upgrade),
    gross_stars: grossStars,
    fee_stars: feeStars,
    net_stars: netStars,
    deducted: Boolean(deduct_wallet),
    status: 'pending',
    error: '',
    created_at: new Date().toISOString(),
    resolved_at: null,
    resolved_by: '',
  };

  b.withdrawals.unshift(w);
  if (b.withdrawals.length > 300) b.withdrawals.length = 300;
  saveBank();

  const autoOk = grossStars <= Number(b.config.autoWithdrawMaxStars || 0) && (w.mode === 'stars' || w.gift_id > 0);
  if (autoOk) {
    try {
      await deliverWithdrawal(w, 'auto:focusbank');
      w.status = 'completed';
      w.resolved_at = new Date().toISOString();
      w.resolved_by = 'auto:focusbank';
      wallet.total_withdrawn_stars += netStars;
      saveBank();
      addBankLog({ type: 'withdraw_auto', actor: 'FocusBank', user_id: user.user_id, username: user.username, amount: netStars, gift: w.gift_title, status: 'ok' });
      addAudit({ actor: 'FocusBank', role: 'owner', action: 'opryup_withdraw_auto', target: user.username ? `@${user.username}` : `#${user.user_id}`, amount: w.mode === 'stars' ? `${netStars}⭐` : w.gift_title, status: 'ok' });
      return { ok: true, withdrawal: w, wallet, delivered: true };
    } catch (err) {
      w.error = err.message;
      w.status = 'pending';
      saveBank();
      addBankLog({ type: 'withdraw_error', actor: 'FocusBank', user_id: user.user_id, username: user.username, amount: netStars, gift: w.gift_title, status: 'error', note: err.message });
    }
  }

  addBankLog({ type: 'withdraw_pending', actor: user.username ? `@${user.username}` : `#${user.user_id}`, user_id: user.user_id, username: user.username, amount: netStars, gift: w.gift_title, status: 'pending' });
  return { ok: true, withdrawal: w, wallet, delivered: false };
}

export async function approveWithdrawal(withdrawId, actor = 'owner') {
  const b = loadBank();
  const w = b.withdrawals.find((x) => x.id === withdrawId);
  if (!w) throw new Error('Заявка на вывод не найдена');
  if (w.status !== 'pending') throw new Error('Заявка уже обработана');
  await deliverWithdrawal(w, actor);
  w.status = 'completed';
  w.error = '';
  w.resolved_at = new Date().toISOString();
  w.resolved_by = actor;
  const wallet = getOrCreateWallet({ user_id: w.user_id, username: w.username });
  wallet.total_withdrawn_stars += w.net_stars;
  wallet.updated_at = new Date().toISOString();
  saveBank();
  addBankLog({ type: 'withdraw_approved', actor, user_id: w.user_id, username: w.username, amount: w.net_stars, gift: w.gift_title, status: 'ok' });
  addAudit({ actor, role: 'owner', action: 'opryup_withdraw_approve', target: w.username ? `@${w.username}` : `#${w.user_id}`, amount: w.mode === 'stars' ? `${w.net_stars}⭐` : w.gift_title, status: 'ok' });
  return { ok: true, withdrawal: w, wallet };
}

export function rejectWithdrawal(withdrawId, reason = '', actor = 'owner') {
  const b = loadBank();
  const w = b.withdrawals.find((x) => x.id === withdrawId);
  if (!w) throw new Error('Заявка не найдена');
  if (w.status !== 'pending') throw new Error('Заявка уже обработана');
  const wallet = getOrCreateWallet({ user_id: w.user_id, username: w.username });
  wallet.stars_balance += Number(w.gross_stars || 0);
  wallet.updated_at = new Date().toISOString();
  w.status = 'rejected';
  w.error = reason || 'Отклонено, возвращено на баланс моста @FocusBank';
  w.resolved_at = new Date().toISOString();
  w.resolved_by = actor;
  saveBank();
  addBankLog({ type: 'withdraw_rejected', actor, user_id: w.user_id, username: w.username, amount: w.gross_stars, gift: w.gift_title, status: 'rejected', note: w.error });
  return { ok: true, withdrawal: w };
}

export function recordGameEvent({ user_id, username = '', game = '', bet = 0, payout = 0, gift = '', note = '' }) {
  addBankLog({
    type: `game_${String(game || 'spin').slice(0, 24)}`,
    actor: username ? `@${username}` : `#${user_id || 0}`,
    user_id: Number(user_id || 0),
    username: String(username || '').replace(/^@/, ''),
    amount: Number(payout) - Number(bet),
    gift: String(gift || ''),
    status: 'ok',
    note: note || `bet=${bet} payout=${payout}`,
  });
  return { ok: true };
}

export function trackReferral(newUser, referrerId) {
  const b = loadBank();
  const uid = Number(newUser?.user_id || 0);
  const refId = Number(referrerId || 0);
  if (!uid || !refId || uid === refId) return null;
  if (!b.referrals) b.referrals = {};
  if (b.referrals[String(uid)]) return null;
  const walletNew = getOrCreateWallet(newUser);
  const walletRef = getOrCreateWallet({ user_id: refId });
  b.referrals[String(uid)] = { referrer_id: refId, at: new Date().toISOString() };
  walletNew.stars_balance += 50;
  walletRef.stars_balance += 100;
  walletNew.updated_at = new Date().toISOString();
  walletRef.updated_at = new Date().toISOString();
  saveBank();
  addBankLog({ type: 'referral_bonus', actor: `#${uid}`, user_id: refId, amount: 100, status: 'ok', note: `ref by #${refId} -> #${uid}` });
  return { referrer_id: refId, bonus_new: 50, bonus_ref: 100 };
}

export function createPromo({ code, stars = 100, maxUses = 100, active = true }, actor = 'owner') {
  const b = loadBank();
  if (!b.promos) b.promos = defaultPromos();
  const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!clean) throw new Error('Укажите код промокода (латиница/цифры)');
  const amt = Math.max(1, Math.floor(Number(stars || 0)));
  const uses = Math.max(1, Math.floor(Number(maxUses || 100)));
  const prev = b.promos[clean];
  b.promos[clean] = {
    code: clean,
    stars: amt,
    maxUses: uses,
    usedBy: Array.isArray(prev?.usedBy) ? prev.usedBy : [],
    active: Boolean(active),
    created_at: prev?.created_at || new Date().toISOString(),
  };
  saveBank();
  addBankLog({ type: 'promo_create', actor, amount: amt, status: 'ok', note: `${clean} (max=${uses})` });
  return b.promos[clean];
}

export function redeemPromo(user, rawCode) {
  const b = loadBank();
  if (!b.promos) b.promos = defaultPromos();
  const clean = String(rawCode || '').trim().toUpperCase();
  const promo = b.promos[clean];
  if (!promo || !promo.active) throw new Error('Промокод не найден или отключён');
  const uid = Number(user.user_id);
  if (!Array.isArray(promo.usedBy)) promo.usedBy = [];
  if (promo.usedBy.includes(uid)) throw new Error('Вы уже активировали этот промокод');
  if (promo.usedBy.length >= promo.maxUses) throw new Error('Лимит активаций промокода исчерпан');

  const wallet = getOrCreateWallet(user);
  wallet.stars_balance += Number(promo.stars);
  wallet.updated_at = new Date().toISOString();
  promo.usedBy.push(uid);
  saveBank();
  addBankLog({ type: 'promo_redeem', actor: user.username ? `@${user.username}` : `#${uid}`, user_id: uid, username: user.username, amount: promo.stars, status: 'ok', note: clean });
  return { ok: true, code: clean, stars: promo.stars, balance: wallet.stars_balance };
}

export function claimDailyBonus(user) {
  const b = loadBank();
  const wallet = getOrCreateWallet(user);
  const now = Date.now();
  const last = wallet.last_daily_at ? new Date(wallet.last_daily_at).getTime() : 0;
  const diff = now - last;
  const dayMs = 24 * 60 * 60 * 1000;
  if (last && diff < dayMs) {
    const leftMin = Math.ceil((dayMs - diff) / 60000);
    const hrs = Math.floor(leftMin / 60);
    const mins = leftMin % 60;
    throw new Error(`Бонус уже получен! Следующий через ${hrs} ч ${mins} мин.`);
  }
  const streak = last && diff < dayMs * 2 ? Math.min(7, Number(wallet.daily_streak || 0) + 1) : 1;
  const reward = 50 + (streak - 1) * 25;
  wallet.daily_streak = streak;
  wallet.last_daily_at = new Date(now).toISOString();
  wallet.stars_balance += reward;
  wallet.updated_at = new Date(now).toISOString();
  saveBank();
  addBankLog({ type: 'daily_bonus', actor: user.username ? `@${user.username}` : `#${user.user_id}`, user_id: user.user_id, username: user.username, amount: reward, status: 'ok', note: `streak=${streak}` });
  return { ok: true, reward, streak, balance: wallet.stars_balance };
}

export async function buyGiftToInventory(user, giftRef) {
  await getActiveGiftCatalog();
  const mapped = findMappedGift(giftRef);
  if (!mapped) throw new Error('Подарок не найден в каталоге');
  const price = Math.max(1, Math.floor(Number(mapped.stars || 0)));
  const wallet = getOrCreateWallet(user);
  if (wallet.stars_balance < price) {
    throw new Error(`Недостаточно ⭐ (нужно ${price} ⭐, у вас ${wallet.stars_balance} ⭐)`);
  }
  wallet.stars_balance -= price;
  const item = {
    uid: `inv_${crypto.randomBytes(4).toString('hex')}`,
    gift_id: mapped.gift_id,
    title: mapped.title,
    slug: mapped.slug,
    stars_value: price,
    from: 'shop',
    at: new Date().toISOString(),
  };
  wallet.inventory.unshift(item);
  wallet.updated_at = new Date().toISOString();
  saveBank();
  addBankLog({ type: 'gift_buy', actor: user.username ? `@${user.username}` : `#${user.user_id}`, user_id: user.user_id, username: user.username, amount: -price, gift: mapped.title, status: 'ok' });
  return { ok: true, item, gift: mapped, balance: wallet.stars_balance };
}

export function playDiceGame(user, betStars) {
  const bet = Math.floor(Number(betStars || 0));
  if (!Number.isFinite(bet) || bet < 10 || bet > 50000) {
    throw new Error('Ставка должна быть от 10 до 50 000 ⭐');
  }
  const wallet = getOrCreateWallet(user);
  if (wallet.stars_balance < bet) {
    throw new Error(`Недостаточно ⭐ для ставки ${bet} ⭐ (баланс: ${wallet.stars_balance} ⭐)`);
  }
  const roll = crypto.randomInt(1, 7); // 1..6
  let mult = 0;
  if (roll === 4) mult = 1;
  else if (roll === 5) mult = 1.8;
  else if (roll === 6) mult = 2.5;
  const payout = Math.floor(bet * mult);
  wallet.stars_balance = wallet.stars_balance - bet + payout;
  wallet.updated_at = new Date().toISOString();
  saveBank();
  recordGameEvent({ user_id: user.user_id, username: user.username, game: 'dice', bet, payout, note: `roll=${roll} x${mult}` });
  return { ok: true, roll, mult, bet, payout, net: payout - bet, balance: wallet.stars_balance };
}

export async function adjustWalletBalance(target, deltaStars, actor = 'owner', note = '') {
  const user = await resolveUser(target);
  const wallet = getOrCreateWallet(user);
  const delta = Math.floor(Number(deltaStars || 0));
  if (!Number.isFinite(delta) || delta === 0) throw new Error('Укажите ненулевую сумму ⭐');
  wallet.stars_balance = Math.max(0, wallet.stars_balance + delta);
  wallet.updated_at = new Date().toISOString();
  saveBank();
  addBankLog({ type: 'wallet_adjust', actor, user_id: user.user_id, username: user.username, amount: delta, status: 'ok', note: note || 'Owner adjust' });
  return { ok: true, user, wallet, delta };
}

export function transferBridgeToCasino(userId, amountStars = null) {
  const b = loadBank();
  const wallet = b.wallets[String(userId)];
  if (!wallet) throw new Error('Кошелёк не найден');
  const amt = amountStars !== null && Number(amountStars) > 0 ? Math.floor(Number(amountStars)) : Number(wallet.stars_balance || 0);
  if (amt <= 0 || wallet.stars_balance < amt) throw new Error('На балансе моста недостаточно ⭐');
  wallet.stars_balance -= amt;
  wallet.updated_at = new Date().toISOString();
  saveBank();
  addBankLog({ type: 'bridge_to_casino', actor: wallet.username ? `@${wallet.username}` : `#${userId}`, user_id: Number(userId), username: wallet.username, amount: amt, status: 'ok', note: 'Credited into OpryUp game balance' });
  return { ok: true, transferred: amt, wallet };
}
