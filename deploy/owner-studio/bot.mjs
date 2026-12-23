/**
 * FocusGram Owner Bot — works with either Telegram @BotFather OR FocusGram's built-in Bot API.
 * Env:
 *   BOT_TOKEN        — bot token (required)
 *   OWNER_ID         — owner numeric user ID (required; locks all admin commands)
 *   BOT_API_BASE     — optional, default https://api.telegram.org (set to FocusGram Bot API URL to run inside FocusGram)
 *   MINIAPP_URL      — optional HTTPS URL for the Owner Mini App button
 *   TELESRV_ADMIN_UI_URL      — default http://127.0.0.1:2600
 *   TELESRV_ADMIN_UI_PASSWORD — owner password
 */
import crypto from 'node:crypto';

const BOT_TOKEN = process.env.BOT_TOKEN || '';
const OWNER_ID = String(process.env.OWNER_ID || '').trim();
const BOT_API_BASE = (process.env.BOT_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
const MINIAPP_URL = (process.env.MINIAPP_URL || '').trim();
const ADMIN_UI_URL = (process.env.TELESRV_ADMIN_UI_URL || 'http://127.0.0.1:2600').replace(/\/+$/, '');
const ADMIN_UI_USER = process.env.TELESRV_ADMIN_UI_USERNAME || 'owpengram';
const OWNER_PASSWORD = process.env.TELESRV_ADMIN_UI_PASSWORD || process.env.OWNER_PASSWORD || '';

if (!BOT_TOKEN || !OWNER_ID || !OWNER_PASSWORD) {
  console.error('Required env: BOT_TOKEN, OWNER_ID, OWNER_PASSWORD (or TELESRV_ADMIN_UI_PASSWORD)');
  process.exit(1);
}

const API = `${BOT_API_BASE}/bot${BOT_TOKEN}`;
let upstream = { cookie: '', csrf: '', expiresAt: 0 };

async function tgCall(method, body = {}) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

function extractCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  const jar = {};
  for (const raw of list) {
    const p = raw.split(';')[0];
    const i = p.indexOf('=');
    if (i > 0) jar[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  return jar;
}

async function adminLogin() {
  const res = await fetch(`${ADMIN_UI_URL}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ADMIN_UI_URL },
    body: JSON.stringify({ username: ADMIN_UI_USER, secret: OWNER_PASSWORD }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || `admin login HTTP ${res.status}`);
  const jar = extractCookies(res);
  upstream = {
    cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
    csrf: json.csrf_token || jar.telesrv_admin_csrf || '',
    expiresAt: Date.now() + 10 * 60 * 60 * 1000,
  };
}

async function adminCall(method, apiPath, body = null, retried = false) {
  if (!upstream.cookie || Date.now() > upstream.expiresAt) await adminLogin();
  const headers = { cookie: upstream.cookie, origin: ADMIN_UI_URL };
  if (method !== 'GET') {
    headers['content-type'] = 'application/json';
    if (upstream.csrf) headers['x-csrf-token'] = upstream.csrf;
  }
  const res = await fetch(`${ADMIN_UI_URL}${apiPath}`, {
    method, headers, body: body ? JSON.stringify(body) : undefined,
  });
  if ((res.status === 401 || res.status === 403) && !retried) {
    await adminLogin();
    return adminCall(method, apiPath, body, true);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
  return data;
}

const cmdId = (p) => `${p}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;

async function handleText(chatId, text) {
  const parts = text.trim().split(/\s+/);
  const cmd = parts[0].toLowerCase().split('@')[0];

  if (cmd === '/start' || cmd === '/help') {
    const replyMarkup = MINIAPP_URL.startsWith('https://')
      ? { inline_keyboard: [[{ text: '🚀 Открыть Owner Mini App', web_app: { url: MINIAPP_URL } }]] }
      : undefined;
    return tgCall('sendMessage', {
      chat_id: chatId,
      reply_markup: replyMarkup,
      text: [
        '👑 FocusGram Owner Bot',
        '',
        '/stats — статистика сервера',
        '/users [поиск] — список пользователей',
        '/stars <user_id> <сумма> — выдать Stars',
        '/premium <user_id> <месяцев> — выдать Premium',
        '/verify <user_id> <on|off> — галочка верификации',
        '/freeze <user_id> <on|off> [причина] — заморозка/бан',
        '/nft <username> <user_id> — выпустить NFT-юзернейм',
        '/broadcast <текст> — рассылка всем пользователям',
      ].join('\n'),
    });
  }

  if (cmd === '/stats') {
    const d = await adminCall('GET', '/api/dashboard');
    const c = d.counts || d.totals || d.stats || d;
    return tgCall('sendMessage', {
      chat_id: chatId,
      text: `📊 FocusGram\n👥 Пользователей: ${c.Users ?? c.users ?? '?'}\n🟢 Онлайн: ${c.OnlineUsers ?? c.online ?? '?'}\n🤖 Ботов: ${c.Bots ?? '?'}\n📢 Каналов: ${c.BroadcastChannels ?? 0} · Групп: ${c.Supergroups ?? 0}`,
    });
  }

  if (cmd === '/users') {
    const q = parts.slice(1).join(' ');
    const data = await adminCall('GET', `/api/accounts?limit=15${q ? `&q=${encodeURIComponent(q)}` : ''}`);
    const list = data.rows || data.items || data.accounts || (Array.isArray(data) ? data : []);
    if (!list.length) return tgCall('sendMessage', { chat_id: chatId, text: 'Пользователей не найдено.' });
    const lines = list.map((u) => {
      const id = u.id ?? u.user_id;
      const name = [u.first_name, u.last_name].filter(Boolean).join(' ') || `User ${id}`;
      return `• ${id} — ${name}${u.username ? ` (@${u.username})` : ''}`;
    });
    return tgCall('sendMessage', { chat_id: chatId, text: lines.join('\n').slice(0, 3900) });
  }

  if (cmd === '/stars' && parts.length >= 3) {
    const uid = Number(parts[1]), amount = Number(parts[2]);
    await adminCall('POST', '/api/actions/grant-stars', {
      command_id: cmdId('stars'), reason: 'Owner Bot', confirm: true, user_id: uid, amount,
    });
    return tgCall('sendMessage', { chat_id: chatId, text: `✅ Начислено ${amount} ⭐ пользователю #${uid}` });
  }

  if (cmd === '/premium' && parts.length >= 3) {
    const uid = Number(parts[1]), months = Number(parts[2]);
    await adminCall('POST', '/api/actions/grant-premium', {
      command_id: cmdId('prem'), reason: 'Owner Bot', confirm: true, user_id: uid, months,
    });
    return tgCall('sendMessage', { chat_id: chatId, text: `💎 Выдан Premium на ${months} мес. пользователю #${uid}` });
  }

  if (cmd === '/verify' && parts.length >= 3) {
    const uid = Number(parts[1]), verified = parts[2] === 'on';
    await adminCall('POST', '/api/actions/set-verified', {
      command_id: cmdId('ver'), reason: 'Owner Bot', confirm: true, user_id: uid, verified,
    });
    return tgCall('sendMessage', { chat_id: chatId, text: `${verified ? '✅ Галочка выдана' : 'Галочка снята'} #${uid}` });
  }

  if (cmd === '/freeze' && parts.length >= 3) {
    const uid = Number(parts[1]), frozen = parts[2] === 'on';
    const reason = parts.slice(3).join(' ') || 'Owner Bot';
    await adminCall('POST', '/api/actions/set-frozen', {
      command_id: cmdId('frz'), reason, confirm: true, user_id: uid, frozen,
    });
    return tgCall('sendMessage', { chat_id: chatId, text: `${frozen ? '❄️ Заморожен' : '🔓 Разморожен'} #${uid}` });
  }

  if (cmd === '/nft' && parts.length >= 3) {
    const username = parts[1].replace(/^@/, ''), uid = Number(parts[2]);
    await adminCall('POST', '/api/actions/mint-collectible-username', {
      command_id: cmdId('nft'), reason: 'Owner Bot', confirm: true, username, owner_user_id: uid, currency: 'USD', amount: 0,
    });
    return tgCall('sendMessage', { chat_id: chatId, text: `🏷 @${username} выпущен → #${uid}` });
  }

  if (cmd === '/broadcast' && parts.length >= 2) {
    const message = text.slice(cmd.length).trim();
    await adminCall('POST', '/api/actions/create-broadcast', {
      command_id: cmdId('bc'), reason: 'Owner Bot', confirm: true, message, target_mode: 'all', user_ids: [],
    });
    return tgCall('sendMessage', { chat_id: chatId, text: '📢 Рассылка запущена всем пользователям.' });
  }

  return tgCall('sendMessage', { chat_id: chatId, text: 'Неизвестная команда. Напишите /help' });
}

let offset = 0;
console.log(`FocusGram Owner Bot polling ${BOT_API_BASE} (owner=${OWNER_ID})...`);
while (true) {
  try {
    const r = await tgCall('getUpdates', { offset, timeout: 25 });
    if (r?.ok && Array.isArray(r.result)) {
      for (const u of r.result) {
        offset = u.update_id + 1;
        const msg = u.message;
        if (!msg?.text) continue;
        if (String(msg.from?.id || '') !== OWNER_ID) {
          await tgCall('sendMessage', { chat_id: msg.chat.id, text: '⛔ Доступ запрещён.' });
          continue;
        }
        try {
          await handleText(msg.chat.id, msg.text);
        } catch (err) {
          await tgCall('sendMessage', { chat_id: msg.chat.id, text: `Ошибка: ${err.message}` });
        }
      }
    }
  } catch (err) {
    console.error('poll error:', err.message);
    await new Promise((r) => setTimeout(r, 3000));
  }
}
