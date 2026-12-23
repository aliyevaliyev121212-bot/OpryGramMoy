/**
 * FocusGram Tri-Bot Runner:
 *  1) Owner Bot (unlimited server & OpryUp/Gift management + inline approvals)
 *  2) Admin Bot (L1-L4 tiered RBAC + daily Star quotas)
 *  3) FocusBank / Gift & OpryUp User Bot (gift catalog, deposits/withdrawals, promos, daily bonus, dice)
 *
 * Runs against FocusGram's built-in Bot API (default http://127.0.0.1:8081) OR Telegram Bot API.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  bindAdminUser,
  findAdminById,
  findAdminByToken,
  findAdminByUsername,
  findAuthUserByPhone,
  getAudit,
  getAuthUserState,
  getBotsConfig,
  getLevelConfig,
  isAdminExpired,
  issueVirtualNumber,
  linkAuthReferral,
  sanitizeAdmin,
  setAuthUserDesign,
} from './store.mjs';
import {
  execBroadcast,
  execGiftCatalog,
  execGiveGift,
  execGrantAdmin,
  execGrantPremium,
  execGrantStars,
  execImportGiftPack,
  execMassGiftDrop,
  execMintUsername,
  execRevokeAdmin,
  execRevokeSessions,
  execSetFrozen,
  execSetPhone,
  execSetProfile,
  execSetUsername,
  execSetVerified,
  execStats,
  execToggleGiftDrop,
  execUsers,
  extractAccountsList,
  formatShopText,
  listAdmins,
} from './actions.mjs';
import {
  approveWithdrawal,
  buyGiftToInventory,
  claimDailyBonus,
  confirmDeposit,
  createGiftDeposit,
  createPromo,
  getActiveGiftCatalog,
  getBankAdminOverview,
  getBankStatusPublic,
  getOrCreateWallet,
  playDiceGame,
  redeemPromo,
  rejectDeposit,
  rejectWithdrawal,
  requestWithdrawal,
  trackReferral,
} from './opryup-bridge.mjs';

const runtime = {
  owner: { running: false, status: 'stopped', error: '', username: '', abort: null },
  admin: { running: false, status: 'stopped', error: '', username: '', abort: null },
  bank: { running: false, status: 'stopped', error: '', username: '', abort: null },
  auth: { running: false, status: 'stopped', error: '', username: '', abort: null },
};

export function getBotsRuntimeStatus() {
  return {
    owner: { running: runtime.owner.running, status: runtime.owner.status, error: runtime.owner.error, username: runtime.owner.username },
    admin: { running: runtime.admin.running, status: runtime.admin.status, error: runtime.admin.error, username: runtime.admin.username },
    bank: { running: runtime.bank.running, status: runtime.bank.status, error: runtime.bank.error, username: runtime.bank.username },
    auth: { running: runtime.auth.running, status: runtime.auth.status, error: runtime.auth.error, username: runtime.auth.username },
  };
}

async function tgCall(apiBase, token, method, body = {}, signal) {
  const res = await fetch(`${apiBase}/bot${token}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });
  return res.json();
}

const apkFileIdCache = new Map();
const photoFileIdCache = new Map();
const BRAND_ICON_PATH = path.join(path.dirname(new URL(import.meta.url).pathname), 'public', 'focusgram.png');

function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function tgSendDocument(apiBase, token, chatId, filePath, caption = '', signal, extra = {}) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  const cacheKey = `${apiBase}:${filePath}:${stat.mtimeMs}:${stat.size}`;
  const cachedId = apkFileIdCache.get(cacheKey);
  if (cachedId) {
    const r = await tgCall(apiBase, token, 'sendDocument', {
      chat_id: chatId,
      document: cachedId,
      ...(caption ? { caption } : {}),
      ...extra,
    }, signal).catch(() => null);
    if (r?.ok) return r;
    apkFileIdCache.delete(cacheKey);
  }
  const buf = fs.readFileSync(filePath);
  const fd = new FormData();
  fd.set('chat_id', String(chatId));
  if (caption) fd.set('caption', caption);
  if (extra.parse_mode) fd.set('parse_mode', extra.parse_mode);
  if (extra.reply_markup) fd.set('reply_markup', JSON.stringify(extra.reply_markup));
  fd.set('document', new Blob([buf], { type: 'application/vnd.android.package-archive' }), path.basename(filePath));
  const res = await fetch(`${apiBase}/bot${token}/sendDocument`, { method: 'POST', body: fd, signal });
  const json = await res.json().catch(() => null);
  const fid = json?.result?.document?.file_id;
  if (json?.ok && fid) apkFileIdCache.set(cacheKey, fid);
  return json;
}

async function tgSendPhoto(apiBase, token, chatId, filePath, caption = '', extra = {}, signal) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  const cacheKey = `${apiBase}:${filePath}:${stat.mtimeMs}:${stat.size}`;
  const cachedId = photoFileIdCache.get(cacheKey);
  if (cachedId) {
    const r = await tgCall(apiBase, token, 'sendPhoto', {
      chat_id: chatId,
      photo: cachedId,
      ...(caption ? { caption } : {}),
      ...extra,
    }, signal).catch(() => null);
    if (r?.ok) return r;
    if (extra.reply_markup) {
      const stripped = stripKeyboardStyles(extra);
      const r2 = await tgCall(apiBase, token, 'sendPhoto', {
        chat_id: chatId,
        photo: cachedId,
        ...(caption ? { caption } : {}),
        ...stripped,
      }, signal).catch(() => null);
      if (r2?.ok) return r2;
    }
    photoFileIdCache.delete(cacheKey);
  }
  const buf = fs.readFileSync(filePath);
  const sendUpload = async (useExtra) => {
    const fd = new FormData();
    fd.set('chat_id', String(chatId));
    if (caption) fd.set('caption', caption);
    if (useExtra?.parse_mode) fd.set('parse_mode', useExtra.parse_mode);
    if (useExtra?.reply_markup) fd.set('reply_markup', JSON.stringify(useExtra.reply_markup));
    fd.set('photo', new Blob([buf], { type: 'image/png' }), path.basename(filePath));
    const res = await fetch(`${apiBase}/bot${token}/sendPhoto`, { method: 'POST', body: fd, signal });
    return res.json().catch(() => null);
  };
  let json = await sendUpload(extra);
  if (!json?.ok && extra.reply_markup) {
    json = await sendUpload(stripKeyboardStyles(extra));
  }
  const photos = json?.result?.photo;
  const fid = Array.isArray(photos) && photos.length ? photos[photos.length - 1]?.file_id : '';
  if (json?.ok && fid) photoFileIdCache.set(cacheKey, fid);
  return json;
}

function stripKeyboardStyles(extra) {
  if (!extra?.reply_markup?.inline_keyboard) return extra;
  return {
    ...extra,
    reply_markup: {
      ...extra.reply_markup,
      inline_keyboard: extra.reply_markup.inline_keyboard.map((row) =>
        row.map(({ style, ...rest }) => rest)
      ),
    },
  };
}

async function answerCb(apiBase, token, callbackQueryId, text = '', showAlert = false, signal) {
  if (!callbackQueryId) return;
  await tgCall(apiBase, token, 'answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    ...(text ? { text: String(text).slice(0, 190) } : {}),
    ...(showAlert ? { show_alert: true } : {}),
  }, signal).catch(() => {});
}

async function editOrSend(apiBase, token, chatId, messageId, text, extra = {}, signal) {
  const sendWithFallback = async (method, payload) => {
    const r = await tgCall(apiBase, token, method, payload, signal).catch(() => null);
    if (r?.ok) return r;
    if (payload.reply_markup) {
      return tgCall(apiBase, token, method, { ...payload, ...stripKeyboardStyles(payload) }, signal).catch(() => null);
    }
    return r;
  };
  if (messageId) {
    const r = await sendWithFallback('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      ...extra,
    });
    if (r?.ok) return r;
  }
  return sendWithFallback('sendMessage', { chat_id: chatId, text, ...extra });
}

export async function notifyOwnerBot(text, reply_markup) {
  const cfg = getBotsConfig(false);
  const apiBase = (cfg.botApiBase || 'http://127.0.0.1:8081').replace(/\/+$/, '');
  const token = cfg.ownerBot?.token;
  const ownerId = String(cfg.ownerBot?.ownerUserId || '').trim();
  if (!cfg.ownerBot?.enabled || !token || !ownerId) return false;
  try {
    await tgCall(apiBase, token, 'sendMessage', {
      chat_id: Number(ownerId) || ownerId,
      text,
      ...(reply_markup ? { reply_markup } : {}),
    });
    return true;
  } catch {
    return false;
  }
}

export async function notifyUserViaBankBot(userId, text, reply_markup) {
  const cfg = getBotsConfig(false);
  const apiBase = (cfg.botApiBase || 'http://127.0.0.1:8081').replace(/\/+$/, '');
  const token = cfg.bankBot?.token;
  const uid = Number(userId || 0);
  if (!cfg.bankBot?.enabled || !token || !uid) return false;
  try {
    await tgCall(apiBase, token, 'sendMessage', {
      chat_id: uid,
      text,
      ...(reply_markup ? { reply_markup } : {}),
    });
    return true;
  } catch {
    return false;
  }
}

function fmtCounts(d) {
  const c = d.counts || d.totals || d.stats || d;
  return [
    '📊 Статистика FocusGram',
    `👥 Пользователей: ${c.Users ?? c.users ?? '?'}`,
    `🟢 Онлайн: ${c.OnlineUsers ?? c.online ?? '?'}`,
    `🤖 Ботов: ${c.Bots ?? '?'}`,
    `📢 Каналов: ${c.BroadcastChannels ?? 0} · Групп: ${c.Supergroups ?? 0}`,
  ].join('\n');
}

function fmtUsersList(data) {
  const list = extractAccountsList(data);
  if (!list.length) return 'Пользователей не найдено.';
  return list.slice(0, 15).map((u) => {
    const id = u.id ?? u.ID ?? u.user_id;
    const fn = u.first_name ?? u.FirstName ?? '';
    const ln = u.last_name ?? u.LastName ?? '';
    const un = u.username ?? u.Username ?? '';
    const name = [fn, ln].filter(Boolean).join(' ') || `User ${id}`;
    return `• ${id} — ${name}${un ? ` (@${un})` : ''}`;
  }).join('\n').slice(0, 3900);
}

// ============================================================================
// 1. OWNER BOT
// ============================================================================

function ownerMenuText() {
  return [
    '👑 FocusGram Owner Bot (безлимит)',
    '',
    '— Админы L1–L4 —',
    '/giveadmin <@user|id> <1-4> [дней] — выдать админку + ссылку',
    '/deladmin <@user|id> — снять админку',
    '/admins — список админов и лимиты',
    '/prices — тарифы L1–L4',
    '',
    '— Аккаунты —',
    '/stats · /users [поиск]',
    '/stars <@user|id> <сумма>',
    '/premium <@user|id> <мес>',
    '/verify <@user|id> <on|off>',
    '/freeze <@user|id> <on|off> [причина]',
    '/phone <@user|id> <номер>',
    '/username <@user|id> <новый_юз>',
    '/name <@user|id> <Имя> [Фамилия]',
    '/sessions <@user|id> — сбросить сессии',
    '',
    '— Подарки, NFT, @FocusBank —',
    '/gifts — каталог подарков',
    '/gift <@user|id> <gift_id> [подпись]',
    '/massgift <gift_id> <all|id1,id2>',
    '/drop <gift_id> <on|off>',
    '/packs — пакеты подарков',
    '/opryup — статус @FocusBank · /deposits · /withdraws',
    '/promo <CODE> <stars> [uses] — создать промокод',
    '/nft <username> <@user|id> — выпустить NFT-юз',
    '/broadcast <текст> · /audit',
  ].join('\n');
}

function ownerKeyboard(cfg) {
  const mini = cfg.publicMiniappUrl || '';
  const rows = [
    [
      { text: '📊 Статистика', callback_data: 'owner_stats' },
      { text: '🎰 @FocusBank', callback_data: 'owner_opryup' },
    ],
    [
      { text: '📥 Депозиты', callback_data: 'owner_deps' },
      { text: '📤 Выводы', callback_data: 'owner_wdrs' },
    ],
    [
      { text: '🛡️ Админы', callback_data: 'owner_admins' },
      { text: '🎁 Подарки', callback_data: 'owner_gifts' },
    ],
  ];
  if (mini.startsWith('https://')) {
    rows.unshift([{ text: '👑 Открыть Owner Mini App', web_app: { url: mini } }]);
  }
  return { inline_keyboard: rows };
}

function formatOpryUpSummary() {
  const ov = getBankAdminOverview();
  return [
    `🎰 OpryUp ↔ @${ov.config.bankUsername}`,
    `📦 Подарков синхронизировано: ${ov.stats.catalogCount}`,
    `👛 Кошельков: ${ov.stats.walletsCount}`,
    `⏳ Ожидают депозит: ${ov.stats.pendingDeposits}`,
    `⏳ Ожидают вывод: ${ov.stats.pendingWithdrawals}`,
    `⚡ Автовывод до: ${ov.config.autoWithdrawMaxStars} ⭐ (комиссия ${ov.config.withdrawFeePercent}%)`,
  ].join('\n');
}

async function handleOwnerCallback(apiBase, token, cfg, cq, signal) {
  const chatId = cq.message?.chat?.id || cq.from?.id;
  const msgId = cq.message?.message_id;
  const fromId = String(cq.from?.id || '');
  const ownerId = String(cfg.ownerBot.ownerUserId || '').trim();
  if (ownerId && fromId !== ownerId) {
    return answerCb(apiBase, token, cq.id, '⛔ Только для владельца FocusGram', true, signal);
  }
  const actor = cq.from?.username ? `@${cq.from.username}` : `owner:${fromId}`;
  const data = String(cq.data || '');
  const ctx = { role: 'owner', actor, level: null };

  if (data === 'owner_menu') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    return editOrSend(apiBase, token, chatId, msgId, ownerMenuText(), { reply_markup: ownerKeyboard(cfg) }, signal);
  }
  if (data === 'owner_stats') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    return editOrSend(apiBase, token, chatId, msgId, fmtCounts(await execStats(ctx)), {
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Меню', callback_data: 'owner_menu' }]] },
    }, signal);
  }
  if (data === 'owner_opryup') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    return editOrSend(apiBase, token, chatId, msgId, formatOpryUpSummary(), { reply_markup: ownerKeyboard(cfg) }, signal);
  }
  if (data === 'owner_admins') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const list = listAdmins(false);
    const text = list.length
      ? `👥 Администраторы (${list.length}):\n\n` + list.map((a) => `${a.active ? '🟢' : '🔴'} ${a.level_badge} ${a.username ? '@' + a.username : '#' + a.user_id} — ⭐ ${a.stars_used_today}/${a.stars_limit_today}`).join('\n')
      : 'Администраторов пока нет. Выдать: /giveadmin @username <1-4>';
    return editOrSend(apiBase, token, chatId, msgId, text, {
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Меню', callback_data: 'owner_menu' }]] },
    }, signal);
  }
  if (data === 'owner_gifts') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const d = await execGiftCatalog(ctx);
    const list = d.rows || d.items || d.gifts || (Array.isArray(d) ? d : []);
    const text = list.length
      ? list.slice(0, 20).map((g) => `${(g.Enabled ?? g.enabled ?? true) ? '🟢' : '🔴'} #${g.GiftID ?? g.gift_id ?? g.id} — ${g.Title ?? g.title} (${g.Stars ?? g.stars} ⭐)`).join('\n')
      : 'Каталог подарков пуст.';
    return editOrSend(apiBase, token, chatId, msgId, text, {
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Меню', callback_data: 'owner_menu' }]] },
    }, signal);
  }
  if (data === 'owner_deps') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const pending = getBankAdminOverview().deposits.filter((d) => d.status === 'pending');
    if (!pending.length) {
      return editOrSend(apiBase, token, chatId, msgId, '📥 Ожидающих депозитов в @FocusBank нет.', {
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Меню', callback_data: 'owner_menu' }]] },
      }, signal);
    }
    const first = pending[0];
    const who = first.username ? `@${first.username}` : `#${first.user_id}`;
    return editOrSend(apiBase, token, chatId, msgId,
      `📥 Депозит ${first.id} (ожидает ${pending.length} шт.)\n👤 ${who}\n🎁 ${first.gift_title} (${first.stars_value} ⭐)\n🔑 Код: ${first.code}`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ +⭐ на баланс', callback_data: `op_dep_ok:${first.id}:stars` },
              { text: '🎁 В инвентарь', callback_data: `op_dep_ok:${first.id}:gift` },
            ],
            [
              { text: '❌ Отклонить', callback_data: `op_dep_no:${first.id}` },
              { text: '⬅️ Меню', callback_data: 'owner_menu' },
            ],
          ],
        },
      }, signal);
  }
  if (data === 'owner_wdrs') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const pending = getBankAdminOverview().withdrawals.filter((w) => w.status === 'pending');
    if (!pending.length) {
      return editOrSend(apiBase, token, chatId, msgId, '📤 Ожидающих заявок на вывод нет.', {
        reply_markup: { inline_keyboard: [[{ text: '⬅️ Меню', callback_data: 'owner_menu' }]] },
      }, signal);
    }
    const first = pending[0];
    const who = first.username ? `@${first.username}` : `#${first.user_id}`;
    return editOrSend(apiBase, token, chatId, msgId,
      `📤 Вывод ${first.id} (ожидает ${pending.length} шт.)\n👤 ${who}\n${first.mode === 'stars' ? `⭐ ${first.net_stars} Stars` : `🎁 ${first.gift_title}`}${first.error ? `\n⚠️ ${first.error}` : ''}`,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Одобрить и отправить', callback_data: `op_wdr_ok:${first.id}` },
              { text: '❌ Отклонить', callback_data: `op_wdr_no:${first.id}` },
            ],
            [{ text: '⬅️ Меню', callback_data: 'owner_menu' }],
          ],
        },
      }, signal);
  }

  const depOk = data.match(/^op_dep_ok:([^:]+):(stars|gift)$/);
  if (depOk) {
    const [, depId, creditAs] = depOk;
    const r = confirmDeposit(depId, { creditAs, actor });
    await answerCb(apiBase, token, cq.id, `✅ Депозит ${r.deposit.code} подтверждён`, false, signal);
    await notifyUserViaBankBot(
      r.deposit.user_id,
      `✅ Ваш депозит ${r.deposit.code} подтверждён!\n${creditAs === 'gift' ? `🎁 Подарок «${r.deposit.gift_title}» добавлен в инвентарь.` : `⭐ Начислено ${r.deposit.stars_value} ⭐ на баланс!`}\n💰 Текущий баланс: ${r.wallet.stars_balance} ⭐`
    );
    return editOrSend(apiBase, token, chatId, msgId, `✅ Депозит ${r.deposit.code} подтверждён (${creditAs}) для #${r.deposit.user_id}`, {
      reply_markup: { inline_keyboard: [[{ text: '📥 Следующий депозит', callback_data: 'owner_deps' }, { text: '⬅️ Меню', callback_data: 'owner_menu' }]] },
    }, signal);
  }

  const depNo = data.match(/^op_dep_no:([^:]+)$/);
  if (depNo) {
    const r = rejectDeposit(depNo[1], 'Отклонено владельцем', actor);
    await answerCb(apiBase, token, cq.id, '❌ Депозит отклонён', false, signal);
    await notifyUserViaBankBot(r.deposit.user_id, `❌ Депозит ${r.deposit.code} (${r.deposit.gift_title}) отклонён.`);
    return editOrSend(apiBase, token, chatId, msgId, `❌ Депозит ${r.deposit.code} отклонён`, {
      reply_markup: { inline_keyboard: [[{ text: '📥 Следующий депозит', callback_data: 'owner_deps' }, { text: '⬅️ Меню', callback_data: 'owner_menu' }]] },
    }, signal);
  }

  const wdrOk = data.match(/^op_wdr_ok:([^:]+)$/);
  if (wdrOk) {
    const r = await approveWithdrawal(wdrOk[1], actor);
    await answerCb(apiBase, token, cq.id, '✅ Вывод отправлен!', false, signal);
    await notifyUserViaBankBot(
      r.withdrawal.user_id,
      `✅ Вывод ${r.withdrawal.id} выполнен!\n${r.withdrawal.mode === 'stars' ? `⭐ Начислено ${r.withdrawal.net_stars} ⭐` : `🎁 Подарок «${r.withdrawal.gift_title}» отправлен в ваш FocusGram!`}`
    );
    return editOrSend(apiBase, token, chatId, msgId, `✅ Вывод ${r.withdrawal.id} доставлен → #${r.withdrawal.user_id}`, {
      reply_markup: { inline_keyboard: [[{ text: '📤 Следующий вывод', callback_data: 'owner_wdrs' }, { text: '⬅️ Меню', callback_data: 'owner_menu' }]] },
    }, signal);
  }

  const wdrNo = data.match(/^op_wdr_no:([^:]+)$/);
  if (wdrNo) {
    const r = rejectWithdrawal(wdrNo[1], 'Отклонено владельцем', actor);
    await answerCb(apiBase, token, cq.id, '❌ Отклонено, возврат на баланс', false, signal);
    await notifyUserViaBankBot(r.withdrawal.user_id, `❌ Заявка на вывод ${r.withdrawal.id} отклонена. ${r.withdrawal.gross_stars} ⭐ возвращены на баланс.`);
    return editOrSend(apiBase, token, chatId, msgId, `❌ Вывод ${r.withdrawal.id} отклонён, средства возвращены`, {
      reply_markup: { inline_keyboard: [[{ text: '📤 Следующий вывод', callback_data: 'owner_wdrs' }, { text: '⬅️ Меню', callback_data: 'owner_menu' }]] },
    }, signal);
  }

  return answerCb(apiBase, token, cq.id, 'Неизвестное действие', false, signal);
}

async function handleOwnerMessage(apiBase, token, cfg, msg, signal) {
  const chatId = msg.chat.id;
  const fromId = String(msg.from?.id || '');
  const ownerId = String(cfg.ownerBot.ownerUserId || '').trim();
  const reply = (text, extra = {}) => tgCall(apiBase, token, 'sendMessage', { chat_id: chatId, text, ...extra }, signal);

  if (ownerId && fromId !== ownerId) {
    return reply('⛔ Доступ запрещён. Этот бот предназначен только для владельца FocusGram.');
  }

  const text = msg.text.trim();
  const parts = text.split(/\s+/);
  const cmd = parts[0].toLowerCase().split('@')[0];
  const ctx = { role: 'owner', actor: msg.from?.username ? `@${msg.from.username}` : `owner:${fromId}`, level: null };

  if (cmd === '/start' || cmd === '/help') {
    return reply(ownerMenuText(), { reply_markup: ownerKeyboard(cfg) });
  }
  if (cmd === '/prices') return reply(formatShopText());
  if (cmd === '/stats') return reply(fmtCounts(await execStats(ctx)));
  if (cmd === '/users') return reply(fmtUsersList(await execUsers(ctx, parts.slice(1).join(' '), 15)));
  if (cmd === '/opryup') return reply(formatOpryUpSummary(), { reply_markup: ownerKeyboard(cfg) });
  if (cmd === '/deposits') {
    return handleOwnerCallback(apiBase, token, cfg, { id: '', from: msg.from, message: { chat: msg.chat }, data: 'owner_deps' }, signal);
  }
  if (cmd === '/withdraws') {
    return handleOwnerCallback(apiBase, token, cfg, { id: '', from: msg.from, message: { chat: msg.chat }, data: 'owner_wdrs' }, signal);
  }
  if (cmd === '/promo' && parts.length >= 3) {
    const p = createPromo({ code: parts[1], stars: Number(parts[2]), maxUses: Number(parts[3] || 100) }, ctx.actor);
    return reply(`🎟 Промокод ${p.code} создан: +${p.stars} ⭐ (лимит ${p.maxUses} активаций)`);
  }
  if (cmd === '/packs') {
    if (parts[1] === 'import' && parts[2]) {
      await execImportGiftPack(ctx, { pack_id: parts[2], reason: 'Owner Bot pack import' });
      return reply(`📦 Пак ${parts[2]} импортирован в каталог!`);
    }
    return reply('Используйте Mini App → «Ещё → Дропы» для загрузки и импорта паков (включая telegram-full-catalog.zip на 151 подарок!).');
  }
  if (cmd === '/admins') {
    const list = listAdmins(false);
    if (!list.length) return reply('Администраторов пока нет. Выдать: /giveadmin @username <1-4>');
    const lines = list.map((a) => {
      const st = a.active ? '🟢' : '🔴';
      const who = a.username ? `@${a.username}` : `#${a.user_id}`;
      return `${st} ${a.level_badge} ${who} — ⭐ ${a.stars_used_today}/${a.stars_limit_today} сегодня${a.expires_at ? ` (до ${a.expires_at.slice(0, 10)})` : ''}`;
    });
    return reply(`👥 Администраторы (${list.length}):\n\n${lines.join('\n')}`);
  }
  if (cmd === '/giveadmin' && parts.length >= 3) {
    const target = parts[1];
    const level = Number(parts[2]);
    const days = parts[3] ? Number(parts[3]) : 0;
    const res = await execGrantAdmin(ctx, { target, level, days, regenerateToken: true });
    const l = getLevelConfig(level);
    const links = res.links;
    return reply([
      `✅ Выдана админка ${l.badge} ${l.name} → ${res.admin.username ? '@' + res.admin.username : '#' + res.admin.user_id}`,
      `⚡ Лимит Stars: ${l.dailyStarLimit.toLocaleString('ru-RU')} ⭐/день`,
      days ? `⏳ Срок: ${days} дн.` : '⏳ Срок: навсегда',
      '',
      links.bot_link ? `🤖 Ссылка на Admin-бота в FocusGram:\n${links.bot_link}` : '⚠️ Укажите username Admin-бота в Mini App → «Боты».',
      `🌐 Ссылка на Web Mini App:\n${links.web_link}`,
    ].join('\n'));
  }
  if (cmd === '/deladmin' && parts.length >= 2) {
    const res = await execRevokeAdmin(ctx, parts[1]);
    return reply(`🗑 Снята админка ${res.removed.level_badge} ${res.removed.username ? '@' + res.removed.username : '#' + res.removed.user_id}`);
  }
  if (cmd === '/stars' && parts.length >= 3) {
    const r = await execGrantStars(ctx, { target: parts[1], amount: parts[2], reason: 'Owner Bot' });
    return reply(`✅ Начислено ${r.amount} ⭐ → #${r.user.user_id}${r.user.username ? ` (@${r.user.username})` : ''}`);
  }
  if (cmd === '/premium' && parts.length >= 3) {
    const r = await execGrantPremium(ctx, { target: parts[1], months: parts[2], reason: 'Owner Bot' });
    return reply(`💎 Выдан Premium ${r.months} мес. → #${r.user.user_id}`);
  }
  if (cmd === '/verify' && parts.length >= 3) {
    const r = await execSetVerified(ctx, { target: parts[1], verified: parts[2] === 'on', reason: 'Owner Bot' });
    return reply(`${r.verified ? '✅ Галочка выдана' : 'Галочка снята'} → #${r.user.user_id}`);
  }
  if (cmd === '/freeze' && parts.length >= 3) {
    const r = await execSetFrozen(ctx, { target: parts[1], frozen: parts[2] === 'on', reason: parts.slice(3).join(' ') || 'Owner Bot' });
    return reply(`${r.frozen ? '❄️ Заморожен' : '🔓 Разморожен'} → #${r.user.user_id}`);
  }
  if (cmd === '/phone' && parts.length >= 3) {
    const r = await execSetPhone(ctx, { target: parts[1], phone: parts[2], reason: 'Owner Bot' });
    return reply(`📱 Номер изменён на +${r.phone} для #${r.user.user_id}`);
  }
  if (cmd === '/username' && parts.length >= 3) {
    const r = await execSetUsername(ctx, { target: parts[1], username: parts[2], reason: 'Owner Bot' });
    return reply(`🏷 Юзернейм изменён на @${r.username} для #${r.user.user_id}`);
  }
  if (cmd === '/name' && parts.length >= 3) {
    const r = await execSetProfile(ctx, { target: parts[1], first_name: parts[2], last_name: parts.slice(3).join(' '), reason: 'Owner Bot' });
    return reply(`✏️ Имя обновлено для #${r.user.user_id}`);
  }
  if (cmd === '/sessions' && parts.length >= 2) {
    const r = await execRevokeSessions(ctx, { target: parts[1], reason: 'Owner Bot' });
    return reply(`🚪 Все сессии сброшены для #${r.user.user_id}`);
  }
  if (cmd === '/gifts') {
    const data = await execGiftCatalog(ctx);
    const list = data.rows || data.items || data.gifts || (Array.isArray(data) ? data : []);
    if (!list.length) return reply('Каталог подарков пуст.');
    return reply(list.slice(0, 25).map((g) => {
      const id = g.GiftID ?? g.gift_id ?? g.id;
      const title = g.Title ?? g.title ?? `Gift ${id}`;
      const stars = g.Stars ?? g.stars ?? 0;
      const on = (g.Enabled ?? g.enabled ?? true) ? '🟢' : '🔴';
      return `${on} #${id} — ${title} (${stars} ⭐)`;
    }).join('\n'));
  }
  if (cmd === '/gift' && parts.length >= 3) {
    const r = await execGiveGift(ctx, { target: parts[1], gift_id: parts[2], message: parts.slice(3).join(' '), upgrade: false, reason: 'Owner Bot' });
    return reply(`🎁 Подарок #${r.gift_id} отправлен → #${r.user.user_id}`);
  }
  if (cmd === '/massgift' && parts.length >= 3) {
    const mode = parts[2].toLowerCase() === 'all' ? 'all' : 'selected';
    const r = await execMassGiftDrop(ctx, {
      gift_id: parts[1],
      target_mode: mode,
      user_ids: mode === 'selected' ? parts.slice(2).join(',') : '',
      message: '🎁 Массовый дроп от FocusGram!',
      reason: 'Owner Bot massgift',
    });
    return reply(`🚀 Массовый дроп подарка #${r.gift_id}: отправлено ${r.sent} из ${r.total} (ошибок: ${r.failed})`);
  }
  if (cmd === '/drop' && parts.length >= 3) {
    const r = await execToggleGiftDrop(ctx, { gift_id: parts[1], enabled: parts[2] === 'on', reason: 'Owner Bot drop' });
    return reply(`🎁 Дроп #${r.gift_id}: ${r.enabled ? '🟢 ВКЛЮЧЕН' : '🔴 ВЫКЛЮЧЕН'}`);
  }
  if (cmd === '/nft' && parts.length >= 3) {
    const r = await execMintUsername(ctx, { username: parts[1], target: parts[2], reason: 'Owner Bot' });
    return reply(`🏷 NFT @${r.username} выпущен → #${r.user.user_id}`);
  }
  if (cmd === '/broadcast' && parts.length >= 2) {
    await execBroadcast(ctx, { message: text.slice(cmd.length).trim(), target_mode: 'all', reason: 'Owner Bot' });
    return reply('📢 Рассылка запущена всем пользователям.');
  }
  if (cmd === '/audit') {
    const log = getAudit(10);
    if (!log.length) return reply('Журнал пока пуст.');
    return reply(log.map((e) => `${e.status === 'ok' ? '✅' : '❌'} ${e.ts.slice(11, 19)} ${e.actor}: ${e.action} ${e.target} ${e.amount ?? ''}`).join('\n'));
  }
  return reply('Неизвестная команда. Напишите /help');
}

// ============================================================================
// 2. ADMIN BOT (L1-L4)
// ============================================================================

function adminMenuText(admin) {
  const s = sanitizeAdmin(admin, false);
  const lvl = getLevelConfig(s.level);
  const perms = new Set(s.permissions);
  const lines = [
    `${s.level_badge} FocusGram Admin Bot — ${s.level_name}`,
    `⭐ Лимит Stars сегодня: ${s.stars_remaining_today.toLocaleString('ru-RU')} / ${s.stars_limit_today.toLocaleString('ru-RU')} осталось`,
  ];
  if (s.expires_at) lines.push(`⏳ Действует до: ${s.expires_at.slice(0, 10)}`);
  lines.push('', 'Доступные команды:');
  lines.push('/me — мой уровень и лимит');
  if (perms.has('stats')) lines.push('/stats — статистика сервера');
  if (perms.has('users')) lines.push('/users [поиск] — поиск пользователей');
  if (perms.has('stars')) lines.push(`/stars <@user|id> <сумма> — выдать Stars (до ${s.stars_limit_today.toLocaleString('ru-RU')}/день)`);
  if (perms.has('gift')) lines.push('/gifts — каталог подарков\n/gift <@user|id> <gift_id> [подпись] — выдать подарок');
  if (perms.has('gift_upgrade')) lines.push('/gift_nft <@user|id> <gift_id> [подпись] — подарок с NFT-апгрейдом');
  if (perms.has('premium')) lines.push(`/premium <@user|id> <мес> — выдать Premium (до ${lvl?.maxPremiumMonths || 3} мес.)`);
  if (perms.has('verify')) lines.push('/verify <@user|id> <on|off> — галочка верификации');
  if (perms.has('profile')) lines.push('/name <@user|id> <Имя> [Фамилия] — сменить имя');
  if (perms.has('freeze')) lines.push('/freeze <@user|id> <on|off> [причина] — заморозка/бан');
  if (perms.has('nft_username')) lines.push('/nft <username> <@user|id> — выпустить NFT-юзернейм');
  if (perms.has('broadcast')) lines.push('/broadcast <текст> — рассылка всем');
  if (perms.has('revoke_sessions')) lines.push('/sessions <@user|id> — сбросить сессии');
  lines.push('', '/prices — посмотреть тарифы и апгрейд уровня');
  return lines.join('\n');
}

function adminInlineMarkup(admin, cfg) {
  const perms = new Set(sanitizeAdmin(admin, false).permissions);
  const rows = [
    [{ text: '🔄 Мой лимит', callback_data: 'adm_me' }, { text: '💰 Тарифы', callback_data: 'adm_prices' }],
  ];
  const row2 = [];
  if (perms.has('stats')) row2.push({ text: '📊 Статистика', callback_data: 'adm_stats' });
  if (perms.has('gift') || perms.has('gift_upgrade')) row2.push({ text: '🎁 Подарки', callback_data: 'adm_gifts' });
  if (row2.length) rows.push(row2);

  const mini = cfg.publicMiniappUrl ? `${cfg.publicMiniappUrl}/?token=${encodeURIComponent(admin.token)}` : '';
  if (mini.startsWith('https://')) {
    rows.unshift([{ text: '🚀 Открыть Admin Mini App', web_app: { url: mini } }]);
  }
  return { inline_keyboard: rows };
}

function resolveChatAdmin(from) {
  const fromId = from?.id;
  const fromUser = from?.username || '';
  let adm = fromId ? findAdminById(fromId) : null;
  if (!adm && fromUser) {
    adm = findAdminByUsername(fromUser);
    if (adm && fromId && !adm.user_id) {
      bindAdminUser(adm, {
        user_id: fromId,
        username: fromUser,
        display_name: [from?.first_name, from?.last_name].filter(Boolean).join(' '),
      });
    }
  }
  return adm;
}

async function handleAdminCallback(apiBase, token, cfg, cq, signal) {
  const chatId = cq.message?.chat?.id || cq.from?.id;
  const msgId = cq.message?.message_id;
  const admin = resolveChatAdmin(cq.from);
  if (!admin || !admin.active || isAdminExpired(admin)) {
    return answerCb(apiBase, token, cq.id, 'Нет активной админки', true, signal);
  }
  const ctx = {
    role: 'admin',
    adminId: admin.id,
    userId: admin.user_id,
    level: admin.level,
    actor: cq.from?.username ? `@${cq.from.username}` : `admin:${cq.from?.id}`,
  };
  await answerCb(apiBase, token, cq.id, '', false, signal);
  const data = String(cq.data || '');
  if (data === 'adm_me') {
    return editOrSend(apiBase, token, chatId, msgId, adminMenuText(admin), { reply_markup: adminInlineMarkup(admin, cfg) }, signal);
  }
  if (data === 'adm_prices') {
    return editOrSend(apiBase, token, chatId, msgId, formatShopText(), {
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Назад', callback_data: 'adm_me' }]] },
    }, signal);
  }
  if (data === 'adm_stats') {
    return editOrSend(apiBase, token, chatId, msgId, fmtCounts(await execStats(ctx)), {
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Назад', callback_data: 'adm_me' }]] },
    }, signal);
  }
  if (data === 'adm_gifts') {
    const d = await execGiftCatalog(ctx);
    const list = d.rows || d.items || d.gifts || (Array.isArray(d) ? d : []);
    const text = list.length
      ? list.filter((g) => (g.Enabled ?? g.enabled ?? true)).slice(0, 20).map((g) => `🎁 #${g.GiftID ?? g.gift_id ?? g.id} — ${g.Title ?? g.title} (${g.Stars ?? g.stars ?? 0} ⭐)`).join('\n')
      : 'Каталог подарков пуст.';
    return editOrSend(apiBase, token, chatId, msgId, text, {
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Назад', callback_data: 'adm_me' }]] },
    }, signal);
  }
}

async function handleAdminMessage(apiBase, token, cfg, msg, signal) {
  const chatId = msg.chat.id;
  const fromId = msg.from?.id;
  const fromUser = msg.from?.username || '';
  const fromName = [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ');
  const reply = (text, extra = {}) => tgCall(apiBase, token, 'sendMessage', { chat_id: chatId, text, ...extra }, signal);

  const text = msg.text.trim();
  const parts = text.split(/\s+/);
  const cmd = parts[0].toLowerCase().split('@')[0];

  if (cmd === '/start' && parts[1]) {
    const param = parts[1];
    const match = param.match(/^lvl([1-4])_(.+)$/);
    const rawToken = match ? match[2] : param;
    const found = findAdminByToken(rawToken);
    if (!found || !found.active || isAdminExpired(found)) {
      return reply('⛔ Ссылка недействительна или срок админки истёк.\n\n' + formatShopText());
    }
    if (!found.user_id || Number(found.user_id) === Number(fromId)) {
      bindAdminUser(found, { user_id: fromId, username: fromUser, display_name: fromName });
    } else if (Number(found.user_id) !== Number(fromId)) {
      return reply('⛔ Эта ссылка уже активирована другим аккаунтом.');
    }
    return reply(`🎉 Админка активирована!\n\n${adminMenuText(found)}`, { reply_markup: adminInlineMarkup(found, cfg) });
  }

  if (cmd === '/prices') return reply(formatShopText());

  const admin = resolveChatAdmin(msg.from);
  if (!admin || !admin.active || isAdminExpired(admin)) {
    return reply('👋 У вас пока нет активной админки FocusGram.\n\n' + formatShopText());
  }

  const ctx = {
    role: 'admin',
    adminId: admin.id,
    userId: admin.user_id,
    level: admin.level,
    actor: fromUser ? `@${fromUser}` : `admin:${fromId}`,
  };

  if (cmd === '/start' || cmd === '/help' || cmd === '/me') {
    return reply(adminMenuText(admin), { reply_markup: adminInlineMarkup(admin, cfg) });
  }
  if (cmd === '/stats') return reply(fmtCounts(await execStats(ctx)));
  if (cmd === '/users') return reply(fmtUsersList(await execUsers(ctx, parts.slice(1).join(' '), 15)));
  if (cmd === '/stars' && parts.length >= 3) {
    const r = await execGrantStars(ctx, { target: parts[1], amount: parts[2], reason: `Admin Bot L${admin.level}` });
    return reply(`✅ Начислено ${r.amount} ⭐ → #${r.user.user_id}\n📊 Остаток на сегодня: ${r.quota.remaining.toLocaleString('ru-RU')} / ${r.quota.limit.toLocaleString('ru-RU')} ⭐`);
  }
  if (cmd === '/gifts') {
    const data = await execGiftCatalog(ctx);
    const list = data.rows || data.items || data.gifts || (Array.isArray(data) ? data : []);
    if (!list.length) return reply('Каталог подарков пуст.');
    return reply(list.filter((g) => (g.Enabled ?? g.enabled ?? true)).slice(0, 25).map((g) => {
      const id = g.GiftID ?? g.gift_id ?? g.id;
      return `🎁 #${id} — ${g.Title ?? g.title ?? 'Gift'} (${g.Stars ?? g.stars ?? 0} ⭐)`;
    }).join('\n'));
  }
  if ((cmd === '/gift' || cmd === '/gift_nft') && parts.length >= 3) {
    const upgrade = cmd === '/gift_nft';
    const r = await execGiveGift(ctx, { target: parts[1], gift_id: parts[2], message: parts.slice(3).join(' '), upgrade, reason: `Admin Bot L${admin.level}` });
    return reply(`${upgrade ? '✨ NFT-подарок' : '🎁 Подарок'} #${r.gift_id} отправлен → #${r.user.user_id}`);
  }
  if (cmd === '/premium' && parts.length >= 3) {
    const r = await execGrantPremium(ctx, { target: parts[1], months: parts[2], reason: `Admin Bot L${admin.level}` });
    return reply(`💎 Выдан Premium ${r.months} мес. → #${r.user.user_id}`);
  }
  if (cmd === '/verify' && parts.length >= 3) {
    const r = await execSetVerified(ctx, { target: parts[1], verified: parts[2] === 'on', reason: `Admin Bot L${admin.level}` });
    return reply(`${r.verified ? '✅ Галочка выдана' : 'Галочка снята'} → #${r.user.user_id}`);
  }
  if (cmd === '/name' && parts.length >= 3) {
    const r = await execSetProfile(ctx, { target: parts[1], first_name: parts[2], last_name: parts.slice(3).join(' '), reason: `Admin Bot L${admin.level}` });
    return reply(`✏️ Имя обновлено → #${r.user.user_id}`);
  }
  if (cmd === '/freeze' && parts.length >= 3) {
    const r = await execSetFrozen(ctx, { target: parts[1], frozen: parts[2] === 'on', reason: parts.slice(3).join(' ') || `Admin Bot L${admin.level}` });
    return reply(`${r.frozen ? '❄️ Заморожен' : '🔓 Разморожен'} → #${r.user.user_id}`);
  }
  if (cmd === '/nft' && parts.length >= 3) {
    const r = await execMintUsername(ctx, { username: parts[1], target: parts[2], reason: `Admin Bot L${admin.level}` });
    return reply(`🏷 NFT @${r.username} выпущен → #${r.user.user_id}`);
  }
  if (cmd === '/sessions' && parts.length >= 2) {
    const r = await execRevokeSessions(ctx, { target: parts[1], reason: `Admin Bot L${admin.level}` });
    return reply(`🚪 Сессии сброшены → #${r.user.user_id}`);
  }
  if (cmd === '/broadcast' && parts.length >= 2) {
    await execBroadcast(ctx, { message: text.slice(cmd.length).trim(), target_mode: 'all', reason: `Admin Bot L${admin.level}` });
    return reply('📢 Рассылка запущена.');
  }
  return reply('Неизвестная команда. Напишите /me');
}

// ============================================================================
// 3. BANKOPRY / GIFT & OPRYUP USER BOT
// ============================================================================

function bankUserFromTg(from) {
  return {
    user_id: Number(from?.id || 0),
    username: String(from?.username || '').replace(/^@/, ''),
    first_name: String(from?.first_name || ''),
    last_name: String(from?.last_name || ''),
  };
}

function bankMainMenuKeyboard(bankStatus) {
  const rows = [
    [
      { text: '🎁 Каталог подарков', callback_data: 'gifts:0' },
      { text: '💰 Мой кошелёк', callback_data: 'wallet' },
    ],
    [
      { text: '📥 Пополнить', callback_data: 'dep_menu' },
      { text: '📤 Вывести в FocusGram', callback_data: 'wdr_menu' },
    ],
    [
      { text: '🎒 Инвентарь', callback_data: 'inv:0' },
      { text: '🎁 Бонус +⭐', callback_data: 'daily' },
    ],
    [
      { text: '🎲 Кости на ⭐', callback_data: 'play_menu' },
    ],
  ];
  if (bankStatus.opryupUrl && bankStatus.opryupUrl.startsWith('https://')) {
    rows[3].push({ text: '🎰 Открыть OpryUp', web_app: { url: bankStatus.opryupUrl } });
  }
  return { inline_keyboard: rows };
}

function bankMainText(wallet, bankStatus) {
  return [
    `🏦 @${bankStatus.bankUsername} — Подарки & Мост OpryUp`,
    '',
    `👤 Аккаунт: ${wallet.username ? `@${wallet.username}` : `#${wallet.user_id}`}`,
    `⭐ Баланс моста: ${Number(wallet.stars_balance || 0).toLocaleString('ru-RU')} ⭐`,
    `🎁 Подарков в инвентаре: ${(wallet.inventory || []).length}`,
    `⚡ Автовывод в FocusGram: до ${bankStatus.autoWithdrawMaxStars.toLocaleString('ru-RU')} ⭐`,
    '',
    'Команды:',
    '/gifts — каталог подарков FocusGram',
    '/deposit stars <сумма> · /deposit gift <название>',
    '/withdraw stars <сумма> · /withdraw gift <название>',
    '/promo <КОД> — активировать промокод (попробуй WELCOME)',
    '/daily — ежедневный бонус · /dice <ставка>',
  ].join('\n');
}

async function notifyOwnerNewDeposit(dep) {
  const who = dep.username ? `@${dep.username} (#${dep.user_id})` : `#${dep.user_id}`;
  await notifyOwnerBot(
    `📥 Новый депозит в @FocusBank!\n👤 ${who}\n🎁 ${dep.gift_title} (${dep.stars_value} ⭐)\n🔑 Код: ${dep.code}`,
    {
      inline_keyboard: [
        [
          { text: '✅ +⭐ на баланс', callback_data: `op_dep_ok:${dep.id}:stars` },
          { text: '🎁 В инвентарь', callback_data: `op_dep_ok:${dep.id}:gift` },
        ],
        [{ text: '❌ Отклонить', callback_data: `op_dep_no:${dep.id}` }],
      ],
    }
  );
}

async function notifyOwnerPendingWithdrawal(w) {
  const who = w.username ? `@${w.username} (#${w.user_id})` : `#${w.user_id}`;
  await notifyOwnerBot(
    `📤 Заявка на вывод ${w.id}!\n👤 ${who}\n${w.mode === 'stars' ? `⭐ ${w.net_stars} Stars` : `🎁 ${w.gift_title}`}${w.error ? `\n⚠️ ${w.error}` : ''}`,
    {
      inline_keyboard: [[
        { text: '✅ Одобрить и отправить', callback_data: `op_wdr_ok:${w.id}` },
        { text: '❌ Отклонить (возврат)', callback_data: `op_wdr_no:${w.id}` },
      ]],
    }
  );
}

async function renderGiftsPage(page = 0) {
  const all = (await getActiveGiftCatalog()).filter((g) => g.enabled !== false);
  const perPage = 6;
  const maxPage = Math.max(0, Math.ceil(all.length / perPage) - 1);
  const cur = Math.min(Math.max(0, Number(page) || 0), maxPage);
  const slice = all.slice(cur * perPage, (cur + 1) * perPage);

  if (!all.length) {
    return {
      text: '🎁 Каталог подарков пока пуст.\nПопросите владельца загрузить пакет подарков в панели (например telegram-full-catalog.zip).',
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Меню', callback_data: 'menu' }]] },
    };
  }

  const lines = [
    `🎁 Каталог подарков FocusGram (стр. ${cur + 1}/${maxPage + 1}, всего ${all.length})`,
    '',
    ...slice.map((g) => `• #${g.gift_id} ${g.title} — ${g.stars} ⭐`),
    '',
    'Нажмите на подарок, чтобы купить, пополнить или вывести:',
  ];

  const rows = [];
  for (let i = 0; i < slice.length; i += 2) {
    const pair = slice.slice(i, i + 2).map((g) => ({
      text: `🎁 ${g.title} (${g.stars}⭐)`,
      callback_data: `gift:${g.gift_id}`,
    }));
    rows.push(pair);
  }
  const nav = [];
  if (cur > 0) nav.push({ text: '◀️ Назад', callback_data: `gifts:${cur - 1}` });
  nav.push({ text: '🏠 Меню', callback_data: 'menu' });
  if (cur < maxPage) nav.push({ text: 'Вперёд ▶️', callback_data: `gifts:${cur + 1}` });
  rows.push(nav);

  return { text: lines.join('\n'), reply_markup: { inline_keyboard: rows } };
}

async function handleBankCallback(apiBase, token, cfg, cq, signal) {
  const chatId = cq.message?.chat?.id || cq.from?.id;
  const msgId = cq.message?.message_id;
  const user = bankUserFromTg(cq.from);
  if (!user.user_id) return answerCb(apiBase, token, cq.id, 'Не удалось определить user_id', true, signal);
  const wallet = getOrCreateWallet(user);
  const bankStatus = getBankStatusPublic();
  const data = String(cq.data || '');

  if (data === 'menu') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    return editOrSend(apiBase, token, chatId, msgId, bankMainText(wallet, bankStatus), { reply_markup: bankMainMenuKeyboard(bankStatus) }, signal);
  }

  if (data === 'wallet') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const botUsername = cfg.bankBot?.username || bankStatus.bankUsername;
    const refLink = botUsername ? `https://t.me/${botUsername}?start=ref_${user.user_id}` : `/start ref_${user.user_id}`;
    const text = [
      `💰 Кошелёк ${wallet.username ? `@${wallet.username}` : `#${wallet.user_id}`}`,
      `⭐ Баланс: ${wallet.stars_balance.toLocaleString('ru-RU')} ⭐`,
      `🎁 Подарков в инвентаре: ${wallet.inventory.length}`,
      `📥 Всего пополнено: ${wallet.total_deposited_stars.toLocaleString('ru-RU')} ⭐`,
      `📤 Всего выведено: ${wallet.total_withdrawn_stars.toLocaleString('ru-RU')} ⭐`,
      '',
      `👥 Приглашай друзей (+100 ⭐ тебе, +50 ⭐ другу):\n${refLink}`,
    ].join('\n');
    return editOrSend(apiBase, token, chatId, msgId, text, {
      reply_markup: {
        inline_keyboard: [
          [{ text: '📥 Пополнить', callback_data: 'dep_menu' }, { text: '📤 Вывести', callback_data: 'wdr_menu' }],
          [{ text: '🎒 Инвентарь', callback_data: 'inv:0' }, { text: '🏠 Меню', callback_data: 'menu' }],
        ],
      },
    }, signal);
  }

  const giftsMatch = data.match(/^gifts:(\d+)$/);
  if (giftsMatch) {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const page = await renderGiftsPage(Number(giftsMatch[1]));
    return editOrSend(apiBase, token, chatId, msgId, page.text, { reply_markup: page.reply_markup }, signal);
  }

  const giftMatch = data.match(/^gift:(\d+)$/);
  if (giftMatch) {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const all = await getActiveGiftCatalog();
    const g = all.find((x) => Number(x.gift_id) === Number(giftMatch[1]));
    if (!g) return editOrSend(apiBase, token, chatId, msgId, 'Подарок не найден.', { reply_markup: { inline_keyboard: [[{ text: '⬅️ Каталог', callback_data: 'gifts:0' }]] } }, signal);
    const text = [
      `🎁 ${g.title} (#${g.gift_id})`,
      `⭐ Цена: ${g.stars} ⭐ (конвертация: ${g.convert_stars} ⭐)`,
      g.limited ? '🔥 Лимитированный подарок' : '✨ Доступен в каталоге',
      `💰 Ваш баланс: ${wallet.stars_balance.toLocaleString('ru-RU')} ⭐`,
    ].join('\n');
    return editOrSend(apiBase, token, chatId, msgId, text, {
      reply_markup: {
        inline_keyboard: [
          [{ text: `🎁 Купить в инвентарь (${g.stars} ⭐)`, callback_data: `buy_gift:${g.gift_id}` }],
          [{ text: `📤 Вывести в FocusGram (${g.stars} ⭐)`, callback_data: `wdr_gift:${g.gift_id}` }],
          [{ text: `📥 Депозит этим подарком`, callback_data: `dep_gift:${g.gift_id}` }],
          [{ text: '⬅️ Каталог', callback_data: 'gifts:0' }, { text: '🏠 Меню', callback_data: 'menu' }],
        ],
      },
    }, signal);
  }

  const buyMatch = data.match(/^buy_gift:(\d+)$/);
  if (buyMatch) {
    const r = await buyGiftToInventory(user, buyMatch[1]);
    await answerCb(apiBase, token, cq.id, `🎁 Куплено: ${r.gift.title}!`, true, signal);
    return editOrSend(apiBase, token, chatId, msgId,
      `✅ Подарок «${r.gift.title}» добавлен в ваш инвентарь!\n💰 Остаток баланса: ${r.balance} ⭐\n\nМожете вывести его прямо сейчас в свой профиль FocusGram:`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '📤 Вывести в FocusGram сейчас', callback_data: `wdr_inv:${r.item.uid}` }],
            [{ text: '🎒 Инвентарь', callback_data: 'inv:0' }, { text: '🎁 Каталог', callback_data: 'gifts:0' }],
          ],
        },
      }, signal);
  }

  if (data === 'dep_menu') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    return editOrSend(apiBase, token, chatId, msgId,
      `📥 Пополнение моста @${bankStatus.bankUsername}\n\nВыберите сумму Stars или выберите подарок из каталога для депозита:`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '⭐ 100', callback_data: 'dep_stars:100' }, { text: '⭐ 500', callback_data: 'dep_stars:500' }],
            [{ text: '⭐ 1 000', callback_data: 'dep_stars:1000' }, { text: '⭐ 5 000', callback_data: 'dep_stars:5000' }],
            [{ text: '🎁 Депозит подарком (каталог)', callback_data: 'gifts:0' }],
            [{ text: '🏠 Меню', callback_data: 'menu' }],
          ],
        },
      }, signal);
  }

  const depStars = data.match(/^dep_stars:(\d+)$/);
  if (depStars) {
    const r = await createGiftDeposit({ target: user.user_id, mode: 'stars', amount_stars: Number(depStars[1]) });
    await answerCb(apiBase, token, cq.id, `Заявка ${r.deposit.code} создана`, false, signal);
    await notifyOwnerNewDeposit(r.deposit);
    return editOrSend(apiBase, token, chatId, msgId,
      `📥 Заявка на пополнение создана!\n\n${r.instruction}\n\nПосле проверки владельцем баланс будет зачислен автоматически.`,
      { reply_markup: { inline_keyboard: [[{ text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
  }

  const depGift = data.match(/^dep_gift:(\d+)$/);
  if (depGift) {
    const r = await createGiftDeposit({ target: user.user_id, mode: 'gift', gift_ref: depGift[1] });
    await answerCb(apiBase, token, cq.id, `Заявка ${r.deposit.code} создана`, false, signal);
    await notifyOwnerNewDeposit(r.deposit);
    return editOrSend(apiBase, token, chatId, msgId,
      `📥 Заявка на депозит подарка создана!\n\n${r.instruction}`,
      { reply_markup: { inline_keyboard: [[{ text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
  }

  if (data === 'wdr_menu') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    return editOrSend(apiBase, token, chatId, msgId,
      `📤 Вывод в ваш FocusGram аккаунт (#${user.user_id})\n💰 Доступно: ${wallet.stars_balance.toLocaleString('ru-RU')} ⭐ · 🎁 Подарков: ${wallet.inventory.length}\n⚡ Автовывод: до ${bankStatus.autoWithdrawMaxStars.toLocaleString('ru-RU')} ⭐`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '⭐ Вывести 100', callback_data: 'wdr_stars:100' }, { text: '⭐ Вывести 500', callback_data: 'wdr_stars:500' }],
            [{ text: '⭐ Вывести 1 000', callback_data: 'wdr_stars:1000' }, { text: '⭐ Вывести всё', callback_data: `wdr_stars:${Math.max(1, wallet.stars_balance)}` }],
            [{ text: '🎒 Вывести подарок из инвентаря', callback_data: 'inv:0' }],
            [{ text: '🏠 Меню', callback_data: 'menu' }],
          ],
        },
      }, signal);
  }

  const wdrStars = data.match(/^wdr_stars:(\d+)$/);
  if (wdrStars) {
    const r = await requestWithdrawal({ target: user.user_id, mode: 'stars', amount_stars: Number(wdrStars[1]) });
    if (r.delivered) {
      await answerCb(apiBase, token, cq.id, `✅ Отправлено ${r.withdrawal.net_stars} ⭐!`, true, signal);
      return editOrSend(apiBase, token, chatId, msgId,
        `✅ Мгновенный вывод выполнен!\n⭐ На ваш аккаунт FocusGram начислено ${r.withdrawal.net_stars} ⭐.\n💰 Остаток баланса моста: ${r.wallet.stars_balance} ⭐`,
        { reply_markup: { inline_keyboard: [[{ text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
    }
    await answerCb(apiBase, token, cq.id, '⏳ Заявка отправлена владельцу', false, signal);
    await notifyOwnerPendingWithdrawal(r.withdrawal);
    return editOrSend(apiBase, token, chatId, msgId,
      `⏳ Заявка ${r.withdrawal.id} на вывод ${r.withdrawal.net_stars} ⭐ создана и отправлена владельцу на подтверждение.`,
      { reply_markup: { inline_keyboard: [[{ text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
  }

  const wdrGift = data.match(/^wdr_gift:(\d+)$/);
  if (wdrGift) {
    const r = await requestWithdrawal({ target: user.user_id, mode: 'gift', gift_ref: wdrGift[1] });
    if (r.delivered) {
      await answerCb(apiBase, token, cq.id, `🎁 Отправлено в FocusGram!`, true, signal);
      return editOrSend(apiBase, token, chatId, msgId,
        `✅ Подарок «${r.withdrawal.gift_title}» мгновенно отправлен в ваш FocusGram!\n💰 Остаток баланса: ${r.wallet.stars_balance} ⭐`,
        { reply_markup: { inline_keyboard: [[{ text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
    }
    await answerCb(apiBase, token, cq.id, '⏳ Заявка отправлена владельцу', false, signal);
    await notifyOwnerPendingWithdrawal(r.withdrawal);
    return editOrSend(apiBase, token, chatId, msgId,
      `⏳ Заявка ${r.withdrawal.id} на вывод подарка «${r.withdrawal.gift_title}» отправлена владельцу.`,
      { reply_markup: { inline_keyboard: [[{ text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
  }

  const wdrInv = data.match(/^wdr_inv:([a-zA-Z0-9_-]+)$/);
  if (wdrInv) {
    const r = await requestWithdrawal({ target: user.user_id, mode: 'gift', inv_uid: wdrInv[1] });
    if (r.delivered) {
      await answerCb(apiBase, token, cq.id, '🎁 Подарок доставлен!', true, signal);
      return editOrSend(apiBase, token, chatId, msgId,
        `✅ Подарок «${r.withdrawal.gift_title}» из инвентаря отправлен в ваш FocusGram!`,
        { reply_markup: { inline_keyboard: [[{ text: '🎒 Инвентарь', callback_data: 'inv:0' }, { text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
    }
    await answerCb(apiBase, token, cq.id, '⏳ Заявка отправлена владельцу', false, signal);
    await notifyOwnerPendingWithdrawal(r.withdrawal);
    return editOrSend(apiBase, token, chatId, msgId,
      `⏳ Заявка ${r.withdrawal.id} на вывод «${r.withdrawal.gift_title}» отправлена владельцу.`,
      { reply_markup: { inline_keyboard: [[{ text: '🎒 Инвентарь', callback_data: 'inv:0' }, { text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
  }

  const invMatch = data.match(/^inv:(\d+)$/);
  if (invMatch) {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const items = wallet.inventory || [];
    if (!items.length) {
      return editOrSend(apiBase, token, chatId, msgId,
        '🎒 Ваш инвентарь пока пуст.\nКупите подарок в каталоге за ⭐ или пополните через @FocusBank!',
        { reply_markup: { inline_keyboard: [[{ text: '🎁 Каталог подарков', callback_data: 'gifts:0' }, { text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
    }
    const cur = Number(invMatch[1]) || 0;
    const slice = items.slice(cur * 5, (cur + 1) * 5);
    const lines = [`🎒 Ваш инвентарь (${items.length} подарков):`, ''];
    const rows = slice.map((it) => {
      lines.push(`• ${it.title} (${it.stars_value} ⭐)`);
      return [{ text: `📤 Вывести ${it.title}`, callback_data: `wdr_inv:${it.uid}` }];
    });
    rows.push([{ text: '🎁 Каталог', callback_data: 'gifts:0' }, { text: '🏠 Меню', callback_data: 'menu' }]);
    return editOrSend(apiBase, token, chatId, msgId, lines.join('\n'), { reply_markup: { inline_keyboard: rows } }, signal);
  }

  if (data === 'daily') {
    const r = claimDailyBonus(user);
    await answerCb(apiBase, token, cq.id, `+${r.reward} ⭐ (серия ${r.streak} дн.)`, true, signal);
    return editOrSend(apiBase, token, chatId, msgId,
      `🎁 Ежедневный бонус получен: +${r.reward} ⭐!\n🔥 Серия: ${r.streak} дн.\n💰 Баланс: ${r.balance.toLocaleString('ru-RU')} ⭐`,
      { reply_markup: { inline_keyboard: [[{ text: '🎲 Сыграть в кости', callback_data: 'play_menu' }, { text: '🏠 Меню', callback_data: 'menu' }]] } }, signal);
  }

  if (data === 'play_menu') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    return editOrSend(apiBase, token, chatId, msgId,
      `🎲 Кости на ⭐ (баланс: ${wallet.stars_balance.toLocaleString('ru-RU')} ⭐)\n\nВыпало 1–3: проигрыш\nВыпало 4: x1.0 (возврат)\nВыпало 5: x1.8\nВыпало 6: x2.5\n\nВыберите ставку:`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: '🎲 50 ⭐', callback_data: 'dice:50' }, { text: '🎲 100 ⭐', callback_data: 'dice:100' }],
            [{ text: '🎲 250 ⭐', callback_data: 'dice:250' }, { text: '🎲 1 000 ⭐', callback_data: 'dice:1000' }],
            [{ text: '🏠 Меню', callback_data: 'menu' }],
          ],
        },
      }, signal);
  }

  const diceMatch = data.match(/^dice:(\d+)$/);
  if (diceMatch) {
    const r = playDiceGame(user, Number(diceMatch[1]));
    const badge = r.payout > r.bet ? '🎉 ПОБЕДА!' : r.payout === r.bet ? '🤝 ВОЗВРАТ' : '💨 Мимо';
    await answerCb(apiBase, token, cq.id, `🎲 Выпало ${r.roll} (${badge})`, false, signal);
    return editOrSend(apiBase, token, chatId, msgId,
      `🎲 Бросок: ${r.roll} (x${r.mult}) — ${badge}\nСтавка: ${r.bet} ⭐ · Выигрыш: ${r.payout} ⭐\n💰 Баланс: ${r.balance.toLocaleString('ru-RU')} ⭐`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: `🔁 Ещё ${r.bet} ⭐`, callback_data: `dice:${r.bet}` }, { text: '🎲 Другая ставка', callback_data: 'play_menu' }],
            [{ text: '🏠 Меню', callback_data: 'menu' }],
          ],
        },
      }, signal);
  }

  return answerCb(apiBase, token, cq.id, '', false, signal);
}

async function handleBankMessage(apiBase, token, cfg, msg, signal) {
  const chatId = msg.chat.id;
  const user = bankUserFromTg(msg.from);
  if (!user.user_id) return;
  const wallet = getOrCreateWallet(user);
  const bankStatus = getBankStatusPublic();
  const reply = (text, extra = {}) => tgCall(apiBase, token, 'sendMessage', { chat_id: chatId, text, ...extra }, signal);

  const text = msg.text.trim();
  const parts = text.split(/\s+/);
  const cmd = parts[0].toLowerCase().split('@')[0];

  if (cmd === '/start' || cmd === '/menu' || cmd === '/help') {
    let refNote = '';
    if (cmd === '/start' && parts[1]?.startsWith('ref_')) {
      const refId = Number(parts[1].slice(4));
      const refRes = trackReferral(user, refId);
      if (refRes) {
        refNote = `\n🎉 Бонус за приглашение: +${refRes.bonus_new} ⭐!`;
        await notifyUserViaBankBot(refId, `👥 По вашей ссылке пришёл новый пользователь! Начислено +${refRes.bonus_ref} ⭐`);
      }
    }
    const freshWallet = getOrCreateWallet(user);
    return reply(bankMainText(freshWallet, bankStatus) + refNote, { reply_markup: bankMainMenuKeyboard(bankStatus) });
  }

  if (cmd === '/wallet' || cmd === '/balance') {
    return handleBankCallback(apiBase, token, cfg, { id: '', from: msg.from, message: { chat: msg.chat }, data: 'wallet' }, signal);
  }
  if (cmd === '/gifts' || cmd === '/catalog') {
    const page = await renderGiftsPage(0);
    return reply(page.text, { reply_markup: page.reply_markup });
  }
  if (cmd === '/inventory' || cmd === '/inv') {
    return handleBankCallback(apiBase, token, cfg, { id: '', from: msg.from, message: { chat: msg.chat }, data: 'inv:0' }, signal);
  }
  if (cmd === '/daily') {
    const r = claimDailyBonus(user);
    return reply(`🎁 Ежедневный бонус: +${r.reward} ⭐ (серия ${r.streak} дн.)!\n💰 Баланс: ${r.balance.toLocaleString('ru-RU')} ⭐`);
  }
  if (cmd === '/promo') {
    if (!parts[1]) return reply('Укажите код: /promo WELCOME');
    const r = redeemPromo(user, parts[1]);
    return reply(`🎟 Промокод ${r.code} активирован: +${r.stars} ⭐!\n💰 Баланс: ${r.balance.toLocaleString('ru-RU')} ⭐`);
  }
  if (cmd === '/dice') {
    const bet = Number(parts[1] || 50);
    const r = playDiceGame(user, bet);
    return reply(`🎲 Выпало ${r.roll} (x${r.mult})! Ставка: ${r.bet} ⭐ → Выигрыш: ${r.payout} ⭐\n💰 Баланс: ${r.balance.toLocaleString('ru-RU')} ⭐`);
  }
  if (cmd === '/deposit') {
    if (parts.length < 2) {
      return handleBankCallback(apiBase, token, cfg, { id: '', from: msg.from, message: { chat: msg.chat }, data: 'dep_menu' }, signal);
    }
    const mode = parts[1].toLowerCase() === 'stars' ? 'stars' : 'gift';
    const ref = mode === 'stars' ? 0 : parts.slice(parts[1].toLowerCase() === 'gift' ? 2 : 1).join(' ');
    const amt = mode === 'stars' ? Number(parts[2] || 0) : 0;
    const r = await createGiftDeposit({ target: user.user_id, mode, gift_ref: ref, amount_stars: amt });
    await notifyOwnerNewDeposit(r.deposit);
    return reply(`📥 Заявка ${r.deposit.code} создана!\n\n${r.instruction}`);
  }
  if (cmd === '/withdraw') {
    if (parts.length < 2) {
      return handleBankCallback(apiBase, token, cfg, { id: '', from: msg.from, message: { chat: msg.chat }, data: 'wdr_menu' }, signal);
    }
    const isStars = parts[1].toLowerCase() === 'stars';
    const mode = isStars ? 'stars' : 'gift';
    const ref = isStars ? '' : parts.slice(parts[1].toLowerCase() === 'gift' ? 2 : 1).join(' ');
    const amt = isStars ? Number(parts[2] || 0) : 0;
    const r = await requestWithdrawal({ target: user.user_id, mode, gift_ref: ref, amount_stars: amt });
    if (r.delivered) {
      return reply(`✅ Вывод выполнен мгновенно!\n${mode === 'stars' ? `⭐ Начислено ${r.withdrawal.net_stars} ⭐` : `🎁 Подарок «${r.withdrawal.gift_title}» отправлен в ваш FocusGram!`}\n💰 Остаток баланса: ${r.wallet.stars_balance} ⭐`);
    }
    await notifyOwnerPendingWithdrawal(r.withdrawal);
    return reply(`⏳ Заявка ${r.withdrawal.id} отправлена владельцу на подтверждение.`);
  }

  return reply('Используйте кнопки меню или /help', { reply_markup: bankMainMenuKeyboard(bankStatus) });
}

// ============================================================================
// 4. FOCUSGRAM AUTH & NUMBERS BOT (Modern Card UI + Dedicated APK Download)
// ============================================================================

function isTelegramCloudApi(apiBase) {
  return String(apiBase || '').includes('api.telegram.org');
}

function styledBtn(btn, style, useColors) {
  return useColors && style ? { ...btn, style } : btn;
}

function resolveApkCandidate(cfg, apiBase) {
  const dlDir = fs.existsSync('/sdcard/Download') ? '/sdcard/Download' : path.join(os.homedir(), 'storage/downloads');
  const apkCandidates = [
    cfg.authBot?.apkPath,
    path.join(dlDir, 'FocusGram.apk'),
    path.join(dlDir, 'FocusGram-APK.zip'),
    '/sdcard/Download/FocusGram.apk',
    '/sdcard/Download/FocusGram-APK.zip',
  ].filter(Boolean);
  const maxCloudBytes = 49.5 * 1024 * 1024;
  const isCloud = isTelegramCloudApi(apiBase);
  for (const p of apkCandidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const st = fs.statSync(p);
      if (!st.isFile()) continue;
      if (!isCloud || st.size <= maxCloudBytes) {
        return { path: p, sizeMb: (st.size / 1048576).toFixed(1) };
      }
    } catch {}
  }
  return null;
}

async function renderAuthCard(apiBase, token, chatId, msgObj, payload, signal, preferPhoto = false) {
  const { text, reply_markup, parse_mode = 'HTML' } = payload;
  const msgId = msgObj?.message_id || 0;
  const isPhotoMsg = Boolean(msgObj?.photo?.length);

  if (msgId && isPhotoMsg) {
    const capAttempt = await tgCall(apiBase, token, 'editMessageCaption', {
      chat_id: chatId,
      message_id: msgId,
      caption: text,
      parse_mode,
      reply_markup,
    }, signal).catch(() => null);
    if (capAttempt?.ok) return capAttempt;
    if (reply_markup) {
      const stripped = stripKeyboardStyles({ reply_markup }).reply_markup;
      const capAttempt2 = await tgCall(apiBase, token, 'editMessageCaption', {
        chat_id: chatId,
        message_id: msgId,
        caption: text,
        parse_mode,
        reply_markup: stripped,
      }, signal).catch(() => null);
      if (capAttempt2?.ok) return capAttempt2;
    }
  }

  if (preferPhoto && !msgId && fs.existsSync(BRAND_ICON_PATH)) {
    const photoRes = await tgSendPhoto(apiBase, token, chatId, BRAND_ICON_PATH, text, { parse_mode, reply_markup }, signal);
    if (photoRes?.ok) return photoRes;
  }

  if (msgId && !isPhotoMsg) {
    return editOrSend(apiBase, token, chatId, msgId, text, { parse_mode, reply_markup }, signal);
  }
  return editOrSend(apiBase, token, chatId, 0, text, { parse_mode, reply_markup }, signal);
}

async function sendApkFileOnly(apiBase, token, cfg, chatId, signal) {
  const found = resolveApkCandidate(cfg, apiBase);
  const miniUrl = (cfg.publicMiniappUrl || '').replace(/\/+$/, '');
  const dlLink = miniUrl.startsWith('http')
    ? `\n🔗 <b>Прямая ссылка:</b> ${escHtml(miniUrl)}/download/FocusGram.apk`
    : '\n📁 <b>Путь на устройстве:</b> <code>/sdcard/Download/FocusGram.apk</code>';

  const caption = [
    '📥 <b>FocusGram.apk — Официальный клиент</b>',
    '',
    '<blockquote>⚡ <b>Что внутри:</b>\n• Вход по виртуальному номеру (+7 / +380)\n• Эксклюзивные подарки и звёзды @FocusBank\n• Прямое подключение к серверу FocusGram</blockquote>',
    found ? `📦 <b>Размер файла:</b> <code>${found.sizeMb} MiB</code> • <code>com.focusgram.messenger</code>` : dlLink,
    '',
    '1️⃣ Установи APK на Android\n2️⃣ Введи свой номер из бота — одноразовый код прилетит прямо сюда',
  ].join('\n');

  const markup = {
    inline_keyboard: [
      [styledBtn({ text: '📞 Получить номер', callback_data: 'auth_free_num' }, 'success', isTelegramCloudApi(apiBase))],
      [{ text: '⬅️ Главное меню', callback_data: 'auth_home' }],
    ],
  };

  if (found) {
    const docRes = await tgSendDocument(apiBase, token, chatId, found.path, caption, signal, {
      parse_mode: 'HTML',
      reply_markup: markup,
    });
    if (docRes?.ok) return docRes;
    const docPlain = await tgSendDocument(apiBase, token, chatId, found.path, caption.replace(/<[^>]+>/g, ''), signal);
    if (docPlain?.ok) return docPlain;
  }

  return tgCall(apiBase, token, 'sendMessage', {
    chat_id: chatId,
    text: `${caption}${found ? dlLink : ''}`,
    parse_mode: 'HTML',
    reply_markup: markup,
  }, signal);
}

function authDesignPickerPayload(from, useColors) {
  const name = escHtml([from?.first_name, from?.last_name].filter(Boolean).join(' ') || (from?.username ? `@${from.username}` : 'друг'));
  return {
    parse_mode: 'HTML',
    text: [
      '💎 <b>FocusGram</b> — Выбор интерфейса',
      '',
      `Привет, <b>${name}</b>! 👋`,
      '',
      '<blockquote>Официальный бот <b>FocusGram</b>: моментальная выдача APK, виртуальные номера, коды входа и каталог подарков.</blockquote>',
      '',
      'Выбери стиль меню:',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [styledBtn({ text: '✨ Новый дизайн (Карточка + APK)', callback_data: 'auth_design:new' }, 'success', useColors)],
        [styledBtn({ text: '📋 Классический дизайн', callback_data: 'auth_design:old' }, 'primary', useColors)],
      ],
    },
  };
}

function authProfilePayload(userState, cfg, useColors) {
  const isOld = userState?.design === 'old';
  const catalogBase = (cfg.publicMiniappUrl || '').replace(/\/+$/, '');
  const opryupWebUrl = catalogBase.startsWith('https://') ? `${catalogBase}/opryup/` : '';
  const bankStatus = getBankStatusPublic();
  const webUrl = (bankStatus.opryupUrl && bankStatus.opryupUrl.startsWith('https://')) ? bankStatus.opryupUrl : opryupWebUrl;

  const catalogBtn = webUrl
    ? styledBtn({ text: '🛍 Каталог FocusGram', web_app: { url: webUrl } }, isOld ? '' : 'primary', useColors)
    : styledBtn({ text: '🛍 Каталог FocusGram', callback_data: 'auth_catalog' }, isOld ? '' : 'primary', useColors);

  const w = getOrCreateWallet({ user_id: userState.user_id, username: userState.username, first_name: userState.first_name });
  const nums = userState.numbers || [];
  const numsSummary = nums.length
    ? nums.map((n) => `<code>+${n.raw}</code>`).join(' • ')
    : 'пока не получены';

  const text = isOld
    ? [
        '💎 <b>FocusGram [Классика]</b>',
        '',
        'Мессенджер на базе Telegram со своими подарками, номерами и звёздами на старте.',
        `📞 Выдано номеров: <b>${nums.length}/2</b>`,
        '',
        'Выберите раздел:',
      ].join('\n')
    : [
        '💎 <b>FocusGram</b> • Личный кабинет',
        '',
        '<blockquote>🚀 Независимый мессенджер со своими подарками, звёздами и анонимными номерами без лишних ограничений.</blockquote>',
        `🆔 <b>ID:</b> <code>${userState.user_id}</code>`,
        `📞 <b>Номера (${nums.length}/2):</b> ${numsSummary}`,
        `⭐ <b>Баланс @FocusBank:</b> <b>${w.stars_balance} ⭐</b>`,
        '',
        '👇 <i>Выбери действие или скачай APK сразу:</i>',
      ].join('\n');

  const inline_keyboard = isOld
    ? [
        [catalogBtn],
        [
          styledBtn({ text: '📞 Получить номер', callback_data: 'auth_free_num' }, '', useColors),
          styledBtn({ text: '📥 Получить APK', callback_data: 'auth_get_apk' }, '', useColors),
        ],
        [{ text: '📋 Мои номера', callback_data: 'auth_my_nums' }, { text: '🔢 Мой ID', callback_data: 'auth_my_id' }],
        [{ text: '👥 Рефералы', callback_data: 'auth_refs' }, { text: '📖 Как зайти', callback_data: 'auth_how' }],
        [{ text: '🎨 Сменить дизайн', callback_data: 'auth_choose_design' }],
      ]
    : [
        [
          styledBtn({ text: '📞 Получить номер', callback_data: 'auth_free_num' }, 'success', useColors),
          styledBtn({ text: '📥 Получить APK', callback_data: 'auth_get_apk' }, 'primary', useColors),
        ],
        [catalogBtn],
        [
          { text: '📋 Мои номера', callback_data: 'auth_my_nums' },
          { text: '💎 Профиль / ID', callback_data: 'auth_my_id' },
        ],
        [
          { text: '👥 Рефералы', callback_data: 'auth_refs' },
          { text: '📖 Инструкция', callback_data: 'auth_how' },
        ],
        [{ text: '🎨 Сменить дизайн', callback_data: 'auth_choose_design' }],
      ];

  return { parse_mode: 'HTML', text, reply_markup: { inline_keyboard } };
}

function authCountryPickerPayload(userState, useColors, isOld = false) {
  const nums = userState?.numbers || [];
  const ru = nums.find((n) => String(n.raw).startsWith('7'));
  const ua = nums.find((n) => String(n.raw).startsWith('380'));
  return {
    parse_mode: 'HTML',
    text: [
      '📞 <b>Выдача виртуального номера</b>',
      '',
      '<blockquote>На один аккаунт доступно до 2 бесплатных номеров (1 Россия +7 и 1 Украина +380).</blockquote>',
      `🇷🇺 <b>Россия (+7):</b> ${ru ? `<code>+${ru.raw}</code> ✅` : 'доступен'}`,
      `🇺🇦 <b>Украина (+380):</b> ${ua ? `<code>+${ua.raw}</code> ✅` : 'доступен'}`,
      '',
      'Выбери страну:',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [
          styledBtn({ text: '🇷🇺 +7 Россия', callback_data: 'auth_get_num:ru' }, isOld ? '' : 'primary', useColors),
          styledBtn({ text: '🇺🇦 +380 Украина', callback_data: 'auth_get_num:ua' }, isOld ? '' : 'primary', useColors),
        ],
        [styledBtn({ text: '📥 Получить APK', callback_data: 'auth_get_apk' }, isOld ? '' : 'success', useColors)],
        [{ text: '⬅️ Главное меню', callback_data: 'auth_home' }],
      ],
    },
  };
}

async function sendApkAndCode(apiBase, token, cfg, chatId, numberObj, signal, alreadyExisted = false) {
  const useColors = isTelegramCloudApi(apiBase);
  if (!alreadyExisted) {
    await sendApkFileOnly(apiBase, token, cfg, chatId, signal).catch(() => {});
  }

  await tgCall(apiBase, token, 'sendMessage', {
    chat_id: chatId,
    parse_mode: 'HTML',
    text: [
      alreadyExisted
        ? `📌 <b>Твой закреплённый номер (${escHtml(numberObj.label)}) уже выдан:</b>`
        : `✅ <b>Виртуальный номер (${escHtml(numberObj.label)}) закреплён!</b>`,
      '',
      `<blockquote>📱 Нажми чтобы скопировать:\n<code>+${escHtml(numberObj.raw)}</code>  (${escHtml(numberObj.formatted)})</blockquote>`,
      '🔐 Введи этот номер в приложении <b>FocusGram</b> — одноразовый код для входа придёт прямо в этот чат.',
    ].join('\n'),
    reply_markup: {
      inline_keyboard: [
        [
          styledBtn({ text: '📥 Получить APK', callback_data: 'auth_get_apk' }, 'primary', useColors),
          { text: '📋 Мои номера', callback_data: 'auth_my_nums' },
        ],
        [{ text: '⬅️ Главное меню', callback_data: 'auth_home' }],
      ],
    },
  }, signal);
}

export async function deliverOtpViaAuthBot({ phone, code, expiresIn = 300, purpose = 'login' }) {
  const owner = findAuthUserByPhone(phone);
  if (!owner || !owner.user_id) {
    return { ok: false, errorCode: 'NUMBER_NOT_ISSUED', retryable: false };
  }
  const cfg = getBotsConfig(false);
  const token = cfg.authBot?.token || process.env.AUTH_BOT_TOKEN || '';
  if (!token || cfg.authBot?.enabled === false) {
    return { ok: false, errorCode: 'AUTH_BOT_NOT_CONFIGURED', retryable: true };
  }
  const authApi = (cfg.authBot?.apiBase || process.env.AUTH_BOT_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
  const mins = Math.max(1, Math.round(Number(expiresIn || 300) / 60));
  const cleanCode = String(code || '').trim();
  if (!cleanCode) {
    return { ok: false, errorCode: 'EMPTY_CODE', retryable: false };
  }
  const actionLabel = purpose && purpose !== 'login' ? ` (${escHtml(purpose)})` : '';
  const text = [
    `🔐 <b>Одноразовый код FocusGram${actionLabel}:</b> <code>${escHtml(cleanCode)}</code>`,
    '',
    `📞 <b>Номер:</b> <code>+${escHtml(owner.number.raw)}</code> (${escHtml(owner.number.label)})`,
    `⏳ Действует ~${mins} мин. Никому не передавайте этот код.`,
  ].join('\n');
  try {
    const r = await tgCall(authApi, token, 'sendMessage', {
      chat_id: owner.user_id,
      parse_mode: 'HTML',
      text,
    });
    if (r?.ok) {
      return { ok: true, messageId: r.result?.message_id ? String(r.result.message_id) : 'sent' };
    }
    return { ok: false, errorCode: 'TELEGRAM_SEND_FAILED', retryable: true };
  } catch {
    return { ok: false, errorCode: 'TELEGRAM_UNREACHABLE', retryable: true };
  }
}

async function handleAuthCallback(apiBase, token, cfg, cq, signal) {
  const chatId = cq.message?.chat?.id || cq.from?.id;
  const useColors = isTelegramCloudApi(apiBase);
  const userState = getAuthUserState(cq.from);
  const isOld = userState?.design === 'old';
  const data = String(cq.data || '');

  if (data === 'auth_choose_design') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const p = authDesignPickerPayload(cq.from, useColors);
    return renderAuthCard(apiBase, token, chatId, cq.message, p, signal, false);
  }

  const dMatch = data.match(/^auth_design:(new|old)$/);
  if (dMatch) {
    const next = setAuthUserDesign(cq.from, dMatch[1]);
    await answerCb(apiBase, token, cq.id, dMatch[1] === 'new' ? '✨ Новый дизайн' : '📋 Классический дизайн', false, signal);
    const p = authProfilePayload(next, cfg, useColors);
    return renderAuthCard(apiBase, token, chatId, cq.message, p, signal, dMatch[1] === 'new');
  }

  if (data === 'auth_home') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const p = authProfilePayload(userState, cfg, useColors);
    return renderAuthCard(apiBase, token, chatId, cq.message, p, signal, !isOld);
  }

  if (data === 'auth_get_apk') {
    await answerCb(apiBase, token, cq.id, '📥 Отправляю FocusGram.apk...', false, signal);
    return sendApkFileOnly(apiBase, token, cfg, chatId, signal);
  }

  if (data === 'auth_free_num') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const p = authCountryPickerPayload(userState, useColors, isOld);
    return renderAuthCard(apiBase, token, chatId, cq.message, p, signal, false);
  }

  const numMatch = data.match(/^auth_get_num:(ru|ua)$/);
  if (numMatch) {
    const issued = issueVirtualNumber(cq.from, numMatch[1]);
    await answerCb(
      apiBase,
      token,
      cq.id,
      issued.alreadyExisted ? `📌 Ваш номер: ${issued.number.formatted}` : `📞 Выдан номер ${issued.number.formatted}`,
      false,
      signal
    );
    return sendApkAndCode(apiBase, token, cfg, chatId, issued.number, signal, issued.alreadyExisted);
  }

  if (data === 'auth_code') {
    await answerCb(apiBase, token, cq.id, 'Код приходит при входе в FocusGram', false, signal);
    return tgCall(apiBase, token, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text: '🔐 <b>Одноразовые коды</b>\n\nВведите ваш закреплённый номер (<code>+7</code> или <code>+380</code>) в приложении <b>FocusGram</b> — код мгновенно придёт сюда.',
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Главное меню', callback_data: 'auth_home' }]] },
    }, signal);
  }

  if (data === 'auth_my_nums') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const nums = userState?.numbers || [];
    const text = nums.length
      ? `📞 <b>Мои номера FocusGram (${nums.length}/2)</b>\n\n` +
        nums.map((n, i) => `${i + 1}. ${escHtml(n.label)} — <code>+${escHtml(n.raw)}</code>`).join('\n') +
        '\n\n<blockquote>🔐 Код приходит сюда автоматически при входе по любому из этих номеров.</blockquote>'
      : '📞 <b>Мои номера FocusGram</b>\n\nУ вас пока нет выданных номеров.\nПолучите по одному бесплатному номеру <b>+7</b> и <b>+380</b>!';
    return renderAuthCard(apiBase, token, chatId, cq.message, {
      parse_mode: 'HTML',
      text,
      reply_markup: {
        inline_keyboard: [
          [
            styledBtn({ text: '📞 Получить номер', callback_data: 'auth_free_num' }, isOld ? '' : 'success', useColors),
            styledBtn({ text: '📥 Получить APK', callback_data: 'auth_get_apk' }, isOld ? '' : 'primary', useColors),
          ],
          [{ text: '⬅️ Главное меню', callback_data: 'auth_home' }],
        ],
      },
    }, signal, false);
  }

  if (data === 'auth_my_id') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const w = getOrCreateWallet({ user_id: userState.user_id, username: userState.username, first_name: userState.first_name });
    const text = [
      '💎 <b>Профиль FocusGram</b>',
      '',
      `🆔 <b>Telegram ID:</b> <code>${userState.user_id}</code>`,
      userState.username ? `👤 <b>Username:</b> @${escHtml(userState.username)}` : '',
      `📞 <b>Номеров выдано:</b> ${(userState.numbers || []).length}/2`,
      `⭐ <b>Баланс @FocusBank:</b> ${w.stars_balance} ⭐`,
      `🎁 <b>Подарков в инвентаре:</b> ${(w.inventory || []).length}`,
    ].filter(Boolean).join('\n');
    return renderAuthCard(apiBase, token, chatId, cq.message, {
      parse_mode: 'HTML',
      text,
      reply_markup: {
        inline_keyboard: [
          [styledBtn({ text: '📥 Получить APK', callback_data: 'auth_get_apk' }, isOld ? '' : 'primary', useColors)],
          [{ text: '⬅️ Главное меню', callback_data: 'auth_home' }],
        ],
      },
    }, signal, false);
  }

  if (data === 'auth_refs') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const botUsername = cfg.authBot?.username || runtime.auth.username || 'FocusGramBot';
    const refCount = (userState.referrals || []).length;
    const text = [
      '👥 <b>Реферальная программа FocusGram</b>',
      '',
      `Приглашено друзей: <b>${refCount}</b>`,
      '🎁 Награда: <b>+100 ⭐</b> тебе и <b>+50 ⭐</b> другу!',
      '',
      `🔗 <b>Твоя ссылка:</b>\n<code>https://t.me/${escHtml(botUsername)}?start=ref_${userState.user_id}</code>`,
    ].join('\n');
    return renderAuthCard(apiBase, token, chatId, cq.message, {
      parse_mode: 'HTML',
      text,
      reply_markup: { inline_keyboard: [[{ text: '⬅️ Главное меню', callback_data: 'auth_home' }]] },
    }, signal, false);
  }

  if (data === 'auth_how') {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const text = [
      '📖 <b>Как войти в FocusGram</b>',
      '',
      '1️⃣ Нажми <b>«📥 Получить APK»</b> и установи приложение',
      '2️⃣ Нажми <b>«📞 Получить номер»</b> и выбери <b>+7</b> или <b>+380</b>',
      '3️⃣ Введи выданный номер внутри приложения <b>FocusGram</b>',
      '4️⃣ Одноразовый код входа прилетит прямо в этот чат',
    ].join('\n');
    return renderAuthCard(apiBase, token, chatId, cq.message, {
      parse_mode: 'HTML',
      text,
      reply_markup: {
        inline_keyboard: [
          [
            styledBtn({ text: '📞 Получить номер', callback_data: 'auth_free_num' }, isOld ? '' : 'success', useColors),
            styledBtn({ text: '📥 Получить APK', callback_data: 'auth_get_apk' }, isOld ? '' : 'primary', useColors),
          ],
          [{ text: '⬅️ Главное меню', callback_data: 'auth_home' }],
        ],
      },
    }, signal, false);
  }

  if (data === 'auth_catalog' || /^auth_gifts:\d+$/.test(data)) {
    await answerCb(apiBase, token, cq.id, '', false, signal);
    const pageNum = data === 'auth_catalog' ? 0 : Number(data.split(':')[1] || 0);
    const all = (await getActiveGiftCatalog()).filter((g) => g.enabled !== false);
    const perPage = 8;
    const totalPages = Math.max(1, Math.ceil(all.length / perPage));
    const cur = Math.min(Math.max(0, pageNum), totalPages - 1);
    const slice = all.slice(cur * perPage, (cur + 1) * perPage);
    const lines = slice.length
      ? [`🛍 <b>Каталог подарков FocusGram</b> (стр. ${cur + 1}/${totalPages}, всего ${all.length}):`, '']
        .concat(slice.map((g) => `• ${escHtml(g.title)} — <b>${g.stars} ⭐</b>${g.limited ? ' 🔥' : ''}`))
      : ['🛍 <b>Каталог подарков FocusGram</b> пока пуст.'];
    const nav = [];
    if (cur > 0) nav.push({ text: '⬅️ Назад', callback_data: `auth_gifts:${cur - 1}` });
    if (cur + 1 < totalPages) nav.push({ text: 'Вперёд ➡️', callback_data: `auth_gifts:${cur + 1}` });
    const rows = [];
    if (nav.length) rows.push(nav);
    rows.push([{ text: '⬅️ Главное меню', callback_data: 'auth_home' }]);
    return renderAuthCard(apiBase, token, chatId, cq.message, {
      parse_mode: 'HTML',
      text: lines.join('\n'),
      reply_markup: { inline_keyboard: rows },
    }, signal, false);
  }

  return answerCb(apiBase, token, cq.id, '', false, signal);
}

async function handleAuthMessage(apiBase, token, cfg, msg, signal) {
  const chatId = msg.chat.id;
  const useColors = isTelegramCloudApi(apiBase);
  const userState = getAuthUserState(msg.from);
  const isOld = userState?.design === 'old';
  const text = msg.text.trim();
  const parts = text.split(/\s+/);
  const cmd = parts[0].toLowerCase().split('@')[0];

  if (cmd === '/start') {
    if (parts[1]?.startsWith('ref_')) {
      const refId = Number(parts[1].slice(4));
      const linked = linkAuthReferral(msg.from, refId);
      if (linked) {
        trackReferral({ user_id: userState.user_id, username: userState.username, first_name: userState.first_name }, refId);
      }
    }
    const hasDesign = Boolean(userState.design);
    const p = hasDesign
      ? authProfilePayload(userState, cfg, useColors)
      : authDesignPickerPayload(msg.from, useColors);
    return renderAuthCard(apiBase, token, chatId, null, p, signal, !hasDesign || !isOld);
  }

  if (cmd === '/apk') {
    return sendApkFileOnly(apiBase, token, cfg, chatId, signal);
  }
  if (cmd === '/design') {
    const p = authDesignPickerPayload(msg.from, useColors);
    return renderAuthCard(apiBase, token, chatId, null, p, signal, !isOld);
  }
  if (cmd === '/number') {
    const p = authCountryPickerPayload(userState, useColors, isOld);
    return renderAuthCard(apiBase, token, chatId, null, p, signal, false);
  }
  if (cmd === '/code') {
    return tgCall(apiBase, token, 'sendMessage', {
      chat_id: chatId,
      parse_mode: 'HTML',
      text: '🔐 Коды теперь одноразовые и привязаны к номеру.\nВведи свой номер (<code>+7</code> или <code>+380</code>) в приложении <b>FocusGram</b> — код сразу придёт сюда.',
    }, signal);
  }
  if (cmd === '/numbers') {
    return handleAuthCallback(apiBase, token, cfg, { id: '', from: msg.from, message: { chat: msg.chat }, data: 'auth_my_nums' }, signal);
  }
  if (cmd === '/id') {
    return handleAuthCallback(apiBase, token, cfg, { id: '', from: msg.from, message: { chat: msg.chat }, data: 'auth_my_id' }, signal);
  }

  const p = authProfilePayload(userState, cfg, useColors);
  return renderAuthCard(apiBase, token, chatId, null, p, signal, !isOld);
}

// ============================================================================
// POLLING LOOP & LIFECYCLE
// ============================================================================

const BOT_COMMANDS = {
  owner: [
    { command: 'start', description: 'Главное меню владельца' },
    { command: 'stats', description: 'Статистика сервера' },
    { command: 'opryup', description: 'Статус @FocusBank и заявок' },
    { command: 'deposits', description: 'Ожидающие депозиты' },
    { command: 'withdraws', description: 'Ожидающие выводы' },
    { command: 'gifts', description: 'Каталог подарков' },
    { command: 'admins', description: 'Список админов' },
  ],
  admin: [
    { command: 'me', description: 'Мой уровень и дневной лимит' },
    { command: 'gifts', description: 'Каталог подарков' },
    { command: 'stats', description: 'Статистика сервера' },
    { command: 'prices', description: 'Тарифы L1-L4' },
  ],
  bank: [
    { command: 'start', description: 'Главное меню @FocusBank' },
    { command: 'gifts', description: 'Каталог подарков FocusGram' },
    { command: 'wallet', description: 'Мой баланс и инвентарь' },
    { command: 'deposit', description: 'Пополнить через @FocusBank' },
    { command: 'withdraw', description: 'Вывести Stars или подарок' },
    { command: 'daily', description: 'Ежедневный бонус ⭐' },
    { command: 'promo', description: 'Активировать промокод' },
    { command: 'dice', description: 'Сыграть в кости на ⭐' },
  ],
  auth: [
    { command: 'start', description: 'Главное меню FocusGram' },
    { command: 'apk', description: 'Скачать FocusGram.apk' },
    { command: 'number', description: 'Получить бесплатный номер (+7 / +380)' },
    { command: 'numbers', description: 'Мои виртуальные номера' },
    { command: 'code', description: 'Код для входа в FocusGram' },
    { command: 'design', description: 'Сменить дизайн меню' },
  ],
};

async function pollLoop(role, apiBase, token, onMessage, onCallback) {
  const slot = runtime[role];
  const controller = new AbortController();
  slot.abort = controller;
  slot.running = true;
  slot.status = 'connecting';
  slot.error = '';

  try {
    const me = await tgCall(apiBase, token, 'getMe', {}, controller.signal);
    if (me?.ok && me.result?.username) {
      slot.username = me.result.username;
      slot.status = 'online';
      await tgCall(apiBase, token, 'setMyCommands', { commands: BOT_COMMANDS[role] || [] }, controller.signal).catch(() => {});
    } else if (me?.description) {
      slot.status = 'error';
      slot.error = me.description;
    }
  } catch (err) {
    if (controller.signal.aborted) return;
    slot.status = 'retrying';
    slot.error = err.message;
  }

  let offset = 0;
  while (!controller.signal.aborted) {
    try {
      const cfg = getBotsConfig(false);
      const r = await tgCall(apiBase, token, 'getUpdates', { offset, timeout: 20 }, controller.signal);
      if (r?.ok && Array.isArray(r.result)) {
        slot.status = 'online';
        slot.error = '';
        for (const u of r.result) {
          offset = u.update_id + 1;
          if (u.callback_query && onCallback) {
            try {
              await onCallback(apiBase, token, cfg, u.callback_query, controller.signal);
            } catch (err) {
              await answerCb(apiBase, token, u.callback_query.id, `Ошибка: ${err.message}`, true, controller.signal);
            }
            continue;
          }
          const msg = u.message;
          if (!msg?.text) continue;
          try {
            await onMessage(apiBase, token, cfg, msg, controller.signal);
          } catch (err) {
            await tgCall(apiBase, token, 'sendMessage', { chat_id: msg.chat.id, text: `Ошибка: ${err.message}` }, controller.signal).catch(() => {});
          }
        }
      } else if (r && r.ok === false) {
        slot.status = 'error';
        slot.error = r.description || 'Bot API error';
        await new Promise((res) => setTimeout(res, 5000));
      }
    } catch (err) {
      if (controller.signal.aborted) break;
      slot.status = 'retrying';
      slot.error = err.message;
      await new Promise((res) => setTimeout(res, 4000));
    }
  }
  slot.running = false;
  if (slot.status !== 'error') slot.status = 'stopped';
}

export function restartBots() {
  for (const role of ['owner', 'admin', 'bank', 'auth']) {
    if (runtime[role].abort) {
      runtime[role].abort.abort();
      runtime[role].abort = null;
    }
    runtime[role].running = false;
    runtime[role].status = 'stopped';
    runtime[role].error = '';
  }

  const cfg = getBotsConfig(false);
  const apiBase = (cfg.botApiBase || 'http://127.0.0.1:8081').replace(/\/+$/, '');

  if (cfg.ownerBot.enabled && cfg.ownerBot.token) {
    pollLoop('owner', apiBase, cfg.ownerBot.token, handleOwnerMessage, handleOwnerCallback);
    console.log(`[bots] Owner Bot polling ${apiBase}`);
  }
  if (cfg.adminBot.enabled && cfg.adminBot.token) {
    pollLoop('admin', apiBase, cfg.adminBot.token, handleAdminMessage, handleAdminCallback);
    console.log(`[bots] Admin Bot (L1-L4) polling ${apiBase}`);
  }
  if (cfg.bankBot?.enabled && cfg.bankBot?.token) {
    pollLoop('bank', apiBase, cfg.bankBot.token, handleBankMessage, handleBankCallback);
    console.log(`[bots] FocusBank / Gift Bot polling ${apiBase}`);
  }
  if (cfg.authBot?.enabled && cfg.authBot?.token) {
    const authApi = (cfg.authBot.apiBase || 'https://api.telegram.org').replace(/\/+$/, '');
    pollLoop('auth', authApi, cfg.authBot.token, handleAuthMessage, handleAuthCallback);
    console.log(`[bots] Auth & Numbers Bot polling ${authApi}`);
  }
}

if (process.argv[1] && process.argv[1].endsWith('bots.mjs')) {
  restartBots();
}
