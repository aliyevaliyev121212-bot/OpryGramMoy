import crypto from 'node:crypto';

const ADMIN_UI_URL = (process.env.TELESRV_ADMIN_UI_URL || 'http://127.0.0.1:2600').replace(/\/+$/, '');
const ADMIN_UI_USER = process.env.TELESRV_ADMIN_UI_USERNAME || 'owpengram';
const OWNER_PASSWORD = process.env.TELESRV_ADMIN_UI_PASSWORD || process.env.OWNER_PASSWORD || '';

let upstream = { cookie: '', csrf: '', actor: 'owner', expiresAt: 0 };

function extractSetCookies(res) {
  const list = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
  const jar = {};
  for (const raw of list) {
    const pair = raw.split(';')[0];
    const idx = pair.indexOf('=');
    if (idx > 0) jar[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
  }
  return jar;
}

export async function ensureUpstreamSession(force = false) {
  if (!force && upstream.cookie && Date.now() < upstream.expiresAt) return upstream;
  if (!OWNER_PASSWORD) throw new Error('OWNER_PASSWORD не задан в .env');
  const res = await fetch(`${ADMIN_UI_URL}/api/login`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      origin: ADMIN_UI_URL,
    },
    body: JSON.stringify({ username: ADMIN_UI_USER, secret: OWNER_PASSWORD }),
  });
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) {
    throw new Error(json.error || `Ошибка входа в telesrv-admin (HTTP ${res.status})`);
  }
  const jar = extractSetCookies(res);
  const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
  upstream = {
    cookie,
    csrf: json.csrf_token || jar.telesrv_admin_csrf || '',
    actor: json.actor || 'owner',
    expiresAt: Date.now() + 10 * 60 * 60 * 1000,
  };
  return upstream;
}

export async function callUpstream(method, apiPath, body = null, retried = false) {
  const sess = await ensureUpstreamSession(false);
  const headers = {
    cookie: sess.cookie,
    origin: ADMIN_UI_URL,
  };
  if (method !== 'GET' && body !== null) {
    headers['content-type'] = 'application/json';
    if (sess.csrf) headers['x-csrf-token'] = sess.csrf;
  } else if (method !== 'GET' && sess.csrf) {
    headers['x-csrf-token'] = sess.csrf;
  }
  const res = await fetch(`${ADMIN_UI_URL}${apiPath}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined,
  });
  if ((res.status === 401 || res.status === 403) && !retried) {
    await ensureUpstreamSession(true);
    return callUpstream(method, apiPath, body, true);
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: res.status, ok: res.ok, data: json };
}

export async function callUpstreamMultipart(apiPath, formData, retried = false) {
  const sess = await ensureUpstreamSession(false);
  const headers = {
    cookie: sess.cookie,
    origin: ADMIN_UI_URL,
  };
  if (sess.csrf) headers['x-csrf-token'] = sess.csrf;
  const res = await fetch(`${ADMIN_UI_URL}${apiPath}`, {
    method: 'POST',
    headers,
    body: formData,
  });
  if ((res.status === 401 || res.status === 403) && !retried) {
    await ensureUpstreamSession(true);
    return callUpstreamMultipart(apiPath, formData, true);
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text }; }
  return { status: res.status, ok: res.ok, data: json };
}

export function cmdId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

export function extractAccountsList(data) {
  if (Array.isArray(data)) return data;
  return data?.rows || data?.items || data?.accounts || data?.users || [];
}

export async function resolveUser(identifier) {
  const raw = String(identifier || '').trim();
  if (!raw) throw new Error('Укажите @username или User ID');
  const num = Number(raw);
  if (Number.isFinite(num) && num > 0 && /^\d+$/.test(raw)) {
    const r = await callUpstream('GET', `/api/accounts?q=${encodeURIComponent(raw)}&limit=10`);
    const list = extractAccountsList(r.data);
    const exact = list.find((u) => Number(u.id ?? u.ID ?? u.user_id) === num);
    if (exact) {
      return {
        user_id: Number(exact.id ?? exact.ID ?? exact.user_id),
        username: String(exact.username ?? exact.Username ?? '').replace(/^@/, ''),
        first_name: String(exact.first_name ?? exact.FirstName ?? ''),
        last_name: String(exact.last_name ?? exact.LastName ?? ''),
        phone: String(exact.phone ?? exact.Phone ?? ''),
      };
    }
    return { user_id: num, username: '', first_name: '', last_name: '', phone: '' };
  }

  const clean = raw.replace(/^@/, '').toLowerCase();
  const r = await callUpstream('GET', `/api/accounts?q=${encodeURIComponent(clean)}&limit=25`);
  const list = extractAccountsList(r.data);
  const exact = list.find((u) => String(u.username ?? u.Username ?? '').replace(/^@/, '').toLowerCase() === clean);
  if (!exact) {
    throw new Error(`Пользователь @${clean} не найден на сервере FocusGram`);
  }
  return {
    user_id: Number(exact.id ?? exact.ID ?? exact.user_id),
    username: String(exact.username ?? exact.Username ?? '').replace(/^@/, ''),
    first_name: String(exact.first_name ?? exact.FirstName ?? ''),
    last_name: String(exact.last_name ?? exact.LastName ?? ''),
    phone: String(exact.phone ?? exact.Phone ?? ''),
  };
}
