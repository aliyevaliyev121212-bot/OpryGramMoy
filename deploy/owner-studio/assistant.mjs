import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  execBroadcast,
  execCreateSupplyDrop,
  execEnableStockGifts,
  execGiftCatalog,
  execGiveGift,
  execGrantAdmin,
  execGrantPremium,
  execGrantStars,
  execResetToStockGifts,
  execRevokeAdmin,
  execRevokeSessions,
  execSetFrozen,
  execSetPhone,
  execSetUsername,
  execSetVerified,
  execStats,
  execUsers,
  listAdmins,
  listTelegramGiftTemplates,
} from './actions.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, 'data');
const AI_CONFIG_FILE = path.join(DATA_DIR, 'ai-config.json');

const DEFAULT_MODELS = {
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'meta-llama/llama-3.3-70b-instruct:free',
  gemini: 'gemini-2.0-flash',
  openai: 'gpt-4o-mini',
};

function loadConfigFile() {
  try {
    if (fs.existsSync(AI_CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(AI_CONFIG_FILE, 'utf8'));
    }
  } catch {}
  return {};
}

function resolveEffectiveConfig() {
  const saved = loadConfigFile();
  let provider = String(saved.provider || 'auto').toLowerCase();
  let apiKey = String(saved.apiKey || '').trim();
  let model = String(saved.model || '').trim();
  const autoExecute = saved.autoExecute !== false;

  if (!apiKey) {
    if (process.env.GROQ_API_KEY) {
      apiKey = process.env.GROQ_API_KEY.trim();
      if (provider === 'auto') provider = 'groq';
    } else if (process.env.GEMINI_API_KEY) {
      apiKey = process.env.GEMINI_API_KEY.trim();
      if (provider === 'auto') provider = 'gemini';
    } else if (process.env.OPENROUTER_API_KEY) {
      apiKey = process.env.OPENROUTER_API_KEY.trim();
      if (provider === 'auto') provider = 'openrouter';
    } else if (process.env.OPENAI_API_KEY) {
      apiKey = process.env.OPENAI_API_KEY.trim();
      if (provider === 'auto') provider = 'openai';
    }
  }

  if (provider === 'auto' && apiKey) {
    if (apiKey.startsWith('gsk_')) provider = 'groq';
    else if (apiKey.startsWith('sk-or-')) provider = 'openrouter';
    else if (apiKey.startsWith('AIza')) provider = 'gemini';
    else provider = 'openai';
  }

  if (!model && DEFAULT_MODELS[provider]) model = DEFAULT_MODELS[provider];
  return { provider, apiKey, model, autoExecute };
}

export function getPublicAiConfig() {
  const cfg = resolveEffectiveConfig();
  return {
    provider: cfg.provider,
    model: cfg.model,
    autoExecute: cfg.autoExecute,
    hasKey: Boolean(cfg.apiKey && cfg.provider !== 'local'),
    keyHint: cfg.apiKey ? `•••${cfg.apiKey.slice(-4)}` : '',
  };
}

export function updateAiConfig(patch = {}) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const prev = loadConfigFile();
  const next = {
    provider: patch.provider !== undefined ? String(patch.provider).trim().toLowerCase() : (prev.provider || 'auto'),
    model: patch.model !== undefined ? String(patch.model).trim() : (prev.model || ''),
    autoExecute: patch.autoExecute !== undefined ? Boolean(patch.autoExecute) : (prev.autoExecute !== false),
    apiKey: patch.clearKey ? '' : (patch.apiKey !== undefined && String(patch.apiKey).trim() ? String(patch.apiKey).trim() : (prev.apiKey || '')),
  };
  fs.writeFileSync(AI_CONFIG_FILE, JSON.stringify(next, null, 2), { mode: 0o600 });
  return getPublicAiConfig();
}

const SYSTEM_PROMPT = `Ты — встроенный ИИ-помощник панели владельца FocusGram (OWNER Studio).
Отвечай кратко, по делу, на русском языке.
Верни СТРОГО валидный JSON-объект (без markdown-блоков \`\`\`) следующей структуры:
{
  "reply": "Короткий понятный ответ владельцу",
  "steps": ["шаг 1", "шаг 2"],
  "actions": [
    { "type": "action_name", ...params }
  ]
}

Доступные type в actions:
- "stats" — показать статистику сервера
- "find_user": { "query": "@username или ID или телефон" }
- "list_admins" — список активных админов
- "grant_stars": { "target": "@user|id|phone", "amount": 500, "reason": "..." }
- "grant_premium": { "target": "@user|id|phone", "months": 3, "reason": "..." }
- "set_verified": { "target": "@user|id|phone", "verified": true }
- "set_frozen": { "target": "@user|id|phone", "frozen": true }
- "revoke_sessions": { "target": "@user|id|phone" }
- "set_username": { "target": "@user|id|phone", "username": "newname" }
- "set_phone": { "target": "@user|id|phone", "phone": "+7999..." }
- "grant_admin": { "target": "@user|id|phone", "level": 1..4, "days": 0 }
- "revoke_admin": { "target": "@user|id|phone" }
- "enable_stock" — включить стоковые подарки Telegram
- "reset_stock" — очистить кастомные и оставить только стоковые подарки Telegram
- "create_drop": { "title": "Plush Pepe", "stars": 1000, "supply": 30, "template_slug": "", "add_black_models": true }
- "give_gift": { "target": "@user|id|phone", "gift_query": "мишка" }
- "broadcast": { "message": "текст рассылки" }

Правила:
1. Если пользователь спрашивает вопрос или статистику, используй read-действия ("stats", "find_user", "list_admins") или просто ответь в "reply" с "actions": [].
2. Если в запросе не указан target, но передан context.defaultTarget, подставь его. Если цели нет и она нужна для действия — спроси её в "reply" и оставь "actions": [].
3. Поддерживай несколько действий сразу (например, выдать Stars + Premium + галочку).`;

async function callLlm(cfg, message, context, history = []) {
  const messages = [
    { role: 'system', content: `${SYSTEM_PROMPT}\n\nКонтекст сервера:\n${JSON.stringify(context)}` },
    ...history.slice(-6).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', content: String(m.content || '').slice(0, 800) })),
    { role: 'user', content: message },
  ];

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 16000);
  try {
    let rawText = '';
    if (cfg.provider === 'gemini') {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.model || DEFAULT_MODELS.gemini)}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        signal: controller.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: `${messages[0].content}\n\nЗапрос владельца: ${message}` }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `Gemini HTTP ${res.status}`);
      rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    } else {
      const endpoint = cfg.provider === 'groq'
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : cfg.provider === 'openrouter'
          ? 'https://openrouter.ai/api/v1/chat/completions'
          : 'https://api.openai.com/v1/chat/completions';
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model || DEFAULT_MODELS[cfg.provider] || 'gpt-4o-mini',
          temperature: 0.2,
          response_format: { type: 'json_object' },
          messages,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error?.message || `LLM HTTP ${res.status}`);
      rawText = data?.choices?.[0]?.message?.content || '';
    }

    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
    const parsed = JSON.parse(cleaned);
    return {
      reply: String(parsed.reply || 'Готово.'),
      steps: Array.isArray(parsed.steps) ? parsed.steps.map(String).slice(0, 6) : [],
      actions: Array.isArray(parsed.actions) ? parsed.actions.slice(0, 6) : [],
    };
  } finally {
    clearTimeout(timer);
  }
}

function localParseMultiIntent(input, defaultTarget) {
  const raw = String(input || '').trim();
  const text = raw.toLowerCase().replace(/ё/g, 'е');
  const mUser = raw.match(/@([a-z0-9_]{3,64})/i);
  const mPhone = raw.match(/\+?[0-9]{10,15}/);
  const mId = raw.match(/(?:user\s*id|айди|id|№)\s*[:#]?\s*(\d{2,15})/i);
  const target = mUser ? `@${mUser[1]}` : (mPhone ? mPhone[0] : (mId ? mId[1] : String(defaultTarget || '').trim()));

  const actions = [];
  const steps = [];

  if (/^(привет|здравствуй|хай|ку|йо|hello|hi)\b/i.test(text) && text.length < 40) {
    return {
      reply: 'Привет! Я ИИ-помощник FocusGram. Могу выполнить сразу несколько команд или показать состояние сервера.',
      steps: ['«Найди @username, выдай 1000 звёзд и премиум на 3 месяца»', '«Покажи статистику сервера и список админов»', '«Выпусти 30 штук ПП за 2000 звёзд»'],
      actions: [],
    };
  }

  if (/статистик|сколько\s+юзер|состояни|статус\s+сервер/.test(text)) {
    actions.push({ type: 'stats' });
    steps.push('Собираю статистику пользователей и сервера');
  }
  if (/список\s+админ|кто\s+админ|администратор/.test(text) && !/выда|назнач|забер|удал/.test(text)) {
    actions.push({ type: 'list_admins' });
    steps.push('Загружаю список активных админов');
  }
  if (/найди|поищи|проверь|кто\s+так/.test(text)) {
    const q = raw.replace(/.*?(найди|поищи|проверь|кто\s+такой)\s*/i, '').split(/\s+(?:и|,|выдай|начисли)/i)[0].trim() || target;
    if (q) {
      actions.push({ type: 'find_user', query: q });
      steps.push(`Ищу пользователя ${q}`);
    }
  }

  const starMatch = text.match(/(\d[\d\s]*)\s*(?:звезд|stars|★)/) || text.match(/(?:начисли|выдай|дай)[^0-9]{0,18}(\d[\d\s]*)\s*(?:звезд|stars|★)?/);
  if (/звезд|stars|★/.test(text) && starMatch) {
    const amount = Number(starMatch[1].replace(/\s+/g, ''));
    if (amount > 0) {
      actions.push({ type: 'grant_stars', target, amount, reason: 'OWNER AI Assistant' });
      steps.push(`Начисляю ${amount} ★ для ${target || '(укажите цель)'}`);
    }
  }

  if (/премиум|premium/.test(text)) {
    const mm = text.match(/(\d+)\s*(?:месяц|мес|month)/);
    const months = mm ? Number(mm[1]) : 3;
    actions.push({ type: 'grant_premium', target, months, reason: 'OWNER AI Assistant' });
    steps.push(`Выдаю Premium на ${months} мес. для ${target || '(укажите цель)'}`);
  }

  if (/галоч|верифик|verified/.test(text)) {
    const verified = !/снять|сними|убрать|убери/.test(text);
    actions.push({ type: 'set_verified', target, verified, reason: 'OWNER AI Assistant' });
    steps.push(`${verified ? 'Выдаю' : 'Снимаю'} галочку для ${target || '(укажите цель)'}`);
  }

  if (/фриз|мороз|забан|разбан|размороз|\bban\b/.test(text)) {
    const frozen = !/размороз|разбан|разфриз|снять\s+блок|сними\s+блок/.test(text);
    actions.push({ type: 'set_frozen', target, frozen, reason: 'OWNER AI Assistant' });
    steps.push(`${frozen ? 'Замораживаю' : 'Размораживаю'} ${target || '(укажите цель)'}`);
  }

  if (/админ/.test(text) && /забер|отозв|удал|сним|лиш/.test(text)) {
    actions.push({ type: 'revoke_admin', target });
    steps.push(`Отзываю админку у ${target || '(укажите цель)'}`);
  } else if (/админ|\bl[1-4]\b/.test(text) && /выда|назнач|дай|сделай/.test(text)) {
    const level = text.includes('l4') || text.includes('4 ур') ? 4 : text.includes('l3') || text.includes('3 ур') ? 3 : text.includes('l2') || text.includes('2 ур') ? 2 : 1;
    const dm = text.match(/(\d+)\s*(?:дне|дня|дней|day)/);
    actions.push({ type: 'grant_admin', target, level, days: dm ? Number(dm[1]) : 0 });
    steps.push(`Выдаю админку L${level} для ${target || '(укажите цель)'}`);
  }

  if (/подарк|витрин|каталог/.test(text) && /стоков/.test(text) && /удал|очист|остав/.test(text)) {
    actions.push({ type: 'reset_stock' });
    steps.push('Очищаю кастомные подарки и оставляю только стоковые Telegram');
  } else if (/стоков/.test(text) && /включ|добав|постав/.test(text)) {
    actions.push({ type: 'enable_stock' });
    steps.push('Включаю стоковые подарки Telegram');
  }

  if (/выпуст|дроп|тираж/.test(text) && /штук|шт|звезд|stars|★/.test(text)) {
    const sup = text.match(/(\d+)\s*(?:штук|шт)/);
    const pr = text.match(/(\d+)\s*(?:звезд|stars|★)/);
    const supply = sup ? Number(sup[1]) : 30;
    const stars = pr ? Number(pr[1]) : 500;
    const title = /пп|пепе|pepe/.test(text) ? 'Plush Pepe' : /дуров|durov/.test(text) ? 'Durov Cap' : 'FocusGram Drop';
    actions.push({ type: 'create_drop', title, stars, supply, add_black_models: true });
    steps.push(`Создаю дроп «${title}» (${supply} шт. по ${stars} ★)`);
  }

  if (!actions.length) {
    return {
      reply: 'Пока не подключён внешний LLM-ключ, я понимаю чёткие команды управления сервером. Вы можете вставить бесплатный ключ (Groq / Gemini / OpenRouter) в ⚙️ Настройка ИИ сверху или сформулировать команду, например: «Начислить 500 звёзд @username».',
      steps: ['«Статистика сервера»', '«Найди @username, начисли 1000 звёзд и выдай галочку»', '«Включи стоковые подарки»'],
      actions: [],
    };
  }

  return {
    reply: steps.length > 1 ? `Понял, подготовил ${steps.length} действия:` : steps[0],
    steps,
    actions,
  };
}

const READ_ACTIONS = new Set(['stats', 'find_user', 'list_admins']);

export async function executeActions(ctx, actions = [], baseOrigin = '') {
  const results = [];
  for (const act of actions) {
    const type = String(act?.type || '');
    const reason = String(act?.reason || 'OWNER Studio AI Assistant');
    try {
      if (type === 'stats') {
        const s = await execStats(ctx);
        results.push({ type, ok: true, summary: 'Статистика получена', data: s });
      } else if (type === 'list_admins') {
        const list = listAdmins(true);
        results.push({ type, ok: true, summary: `Активных админов: ${list.length}`, data: list });
      } else if (type === 'find_user') {
        const r = await execUsers(ctx, String(act.query || act.target || ''), 10);
        const list = Array.isArray(r) ? r : (r.accounts || r.users || r.items || []);
        results.push({
          type,
          ok: list.length > 0,
          summary: list.length ? `Найден: @${list[0].username || '—'} (ID ${list[0].id})` : 'Пользователь не найден',
          data: list[0] || null,
        });
      } else if (type === 'grant_stars') {
        if (!act.target) throw new Error('Не указан target (@username / ID / телефон)');
        const out = await execGrantStars(ctx, { target: act.target, amount: Number(act.amount || 0), reason });
        results.push({ type, ok: true, summary: out.message || `+${act.amount} ★ → ${act.target}`, data: out });
      } else if (type === 'grant_premium') {
        if (!act.target) throw new Error('Не указан target');
        const out = await execGrantPremium(ctx, { target: act.target, months: Number(act.months || 3), reason });
        results.push({ type, ok: true, summary: out.message || `Premium ${act.months} мес. → ${act.target}`, data: out });
      } else if (type === 'set_verified') {
        if (!act.target) throw new Error('Не указан target');
        const out = await execSetVerified(ctx, { target: act.target, verified: act.verified !== false, reason });
        results.push({ type, ok: true, summary: out.message || `Галочка → ${act.target}`, data: out });
      } else if (type === 'set_frozen') {
        if (!act.target) throw new Error('Не указан target');
        const out = await execSetFrozen(ctx, { target: act.target, frozen: act.frozen !== false, reason });
        results.push({ type, ok: true, summary: out.message || `${act.frozen !== false ? 'Заморожен' : 'Разморожен'} ${act.target}`, data: out });
      } else if (type === 'revoke_sessions') {
        if (!act.target) throw new Error('Не указан target');
        const out = await execRevokeSessions(ctx, { target: act.target, reason });
        results.push({ type, ok: true, summary: out.message || `Сессии сброшены: ${act.target}`, data: out });
      } else if (type === 'set_username') {
        if (!act.target || !act.username) throw new Error('Укажите target и username');
        const out = await execSetUsername(ctx, { target: act.target, username: String(act.username).replace(/^@/, ''), reason });
        results.push({ type, ok: true, summary: out.message || `Юзернейм обновлён`, data: out });
      } else if (type === 'set_phone') {
        if (!act.target || !act.phone) throw new Error('Укажите target и phone');
        const out = await execSetPhone(ctx, { target: act.target, phone: act.phone, reason });
        results.push({ type, ok: true, summary: out.message || `Телефон обновлён`, data: out });
      } else if (type === 'grant_admin') {
        if (!act.target) throw new Error('Не указан target');
        const out = await execGrantAdmin(ctx, {
          target: act.target,
          level: Number(act.level || 1),
          days: Number(act.days || 0),
          note: 'Выдано через ИИ-помощник',
          baseOrigin,
        });
        results.push({ type, ok: true, summary: `Админка L${act.level || 1} выдана ${act.target}`, data: out });
      } else if (type === 'revoke_admin') {
        if (!act.target) throw new Error('Не указан target');
        const clean = String(act.target).replace(/^@/, '').toLowerCase();
        const adm = listAdmins(true).find((a) => String(a.username || '').toLowerCase() === clean || String(a.user_id) === clean);
        if (!adm) throw new Error(`Админ ${act.target} не найден`);
        await execRevokeAdmin(ctx, adm.id);
        results.push({ type, ok: true, summary: `Админка отозвана у ${act.target}` });
      } else if (type === 'enable_stock') {
        const out = await execEnableStockGifts(ctx, reason);
        results.push({ type, ok: true, summary: `Стоковые подарки включены (${out.enabledCount || 0} шт.)`, data: out });
      } else if (type === 'reset_stock') {
        const out = await execResetToStockGifts(ctx, reason);
        results.push({ type, ok: true, summary: `Оставлены только стоковые Telegram (${out.enabledCount || 0} шт.)`, data: out });
      } else if (type === 'create_drop') {
        const stars = Number(act.stars || 100);
        const tpl = listTelegramGiftTemplates().find((t) =>
          String(t.slug || '').toLowerCase().includes(String(act.template_slug || act.title || '').toLowerCase().replace(/\s+/g, '_'))
        );
        const out = await execCreateSupplyDrop(ctx, {
          title: String(act.title || 'FocusGram Drop'),
          stars,
          convert_stars: Math.floor(stars * 0.8),
          supply: Number(act.supply ?? 30),
          per_user_limit: Number(act.per_user_limit || 0),
          template_slug: String(act.template_slug || tpl?.slug || ''),
          add_black_models: act.add_black_models !== false,
          enabled: true,
          reason,
        });
        results.push({ type, ok: true, summary: `Дроп «${act.title}» (${act.supply ?? 30} шт. по ${stars} ★) создан`, data: out });
      } else if (type === 'give_gift') {
        if (!act.target) throw new Error('Не указан target');
        const catalog = await execGiftCatalog(ctx);
        const gifts = Array.isArray(catalog) ? catalog : (catalog.gifts || catalog.items || []);
        const q = String(act.gift_query || '').toLowerCase().trim();
        const g = gifts.find((x) => q && String(x.title || x.name || '').toLowerCase().includes(q)) || gifts.find((x) => x.enabled !== false);
        if (!g) throw new Error('Подходящий подарок не найден');
        const out = await execGiveGift(ctx, { target: act.target, gift_id: g.id || g.gift_id, reason });
        results.push({ type, ok: true, summary: `Подарок «${g.title || g.name}» отправлен ${act.target}`, data: out });
      } else if (type === 'broadcast') {
        if (!act.message) throw new Error('Пустой текст рассылки');
        const out = await execBroadcast(ctx, { message: String(act.message), target_mode: 'all', reason });
        results.push({ type, ok: true, summary: 'Рассылка отправлена', data: out });
      } else {
        results.push({ type, ok: false, summary: `Неизвестное действие: ${type}` });
      }
    } catch (err) {
      results.push({ type, ok: false, summary: err?.message || 'Ошибка выполнения' });
    }
  }
  return results;
}

export async function handleAssistantMessage(ctx, body = {}, baseOrigin = '') {
  const message = String(body.message || '').trim();
  if (!message) throw new Error('Введите сообщение для ИИ-помощника');
  const defaultTarget = String(body.target || '').trim();
  const cfg = resolveEffectiveConfig();

  let statsSnapshot = {};
  try { statsSnapshot = await execStats(ctx); } catch {}
  const context = {
    actor: ctx.actor,
    role: ctx.role,
    defaultTarget,
    stats: statsSnapshot,
    adminsCount: listAdmins(true).length,
  };

  let plan;
  let mode = 'local';
  if (cfg.apiKey && cfg.provider !== 'local') {
    try {
      plan = await callLlm(cfg, message, context, Array.isArray(body.history) ? body.history : []);
      mode = `llm:${cfg.provider}`;
    } catch (err) {
      plan = localParseMultiIntent(message, defaultTarget);
      plan.steps = [`Fallback (LLM: ${err.message})`, ...(plan.steps || [])];
    }
  } else {
    plan = localParseMultiIntent(message, defaultTarget);
  }

  const actions = Array.isArray(plan.actions) ? plan.actions : [];
  const readOnly = actions.filter((a) => READ_ACTIONS.has(a.type));
  const writes = actions.filter((a) => !READ_ACTIONS.has(a.type));
  const shouldAutoExec = body.execute !== undefined ? Boolean(body.execute) : cfg.autoExecute;

  const executed = [];
  if (readOnly.length) {
    executed.push(...(await executeActions(ctx, readOnly, baseOrigin)));
  }
  let pendingActions = [];
  if (writes.length) {
    if (shouldAutoExec) {
      executed.push(...(await executeActions(ctx, writes, baseOrigin)));
    } else {
      pendingActions = writes;
    }
  }

  return {
    ok: true,
    mode,
    reply: plan.reply,
    steps: plan.steps || [],
    executed,
    pendingActions,
  };
}
