// Моніторинг графіка відключень ROE для однієї черги (за замовчуванням 3.1)
// і відправка змін у Slack. Запускається з GitHub Actions кожні 15 хв;
// сам вирішує, чи настав час перевіряти (див. needCheck).

import fs from 'node:fs';
import * as cheerio from 'cheerio';

const URL = process.env.ROE_URL || 'https://www.roe.vsei.ua/disconnections/';
const QUEUE = process.env.QUEUE || '3.1';
const WEBHOOK = process.env.SLACK_WEBHOOK_URL;
const STATE_FILE = process.env.STATE_FILE || 'state.json';
const TZ = 'Europe/Kyiv';

const WINDOW_START = 12 * 60; // з 12:00 (у хвилинах від півночі)
const WINDOW_END = 23 * 60 + 40; // до ~23:30 (останній запуск cron о 23:37)
const FAST_FROM = 19; // після 19:00 частіше, якщо змін ще не було
const SLOW_MIN = 60;
const FAST_MIN = 30; // сайт оновлюється приблизно раз на 30 хв
const TOLERANCE_MIN = 10; // cron у GitHub запізнюється, тож допуск з запасом

const args = new Set(process.argv.slice(2));
const FORCE = args.has('--force') || process.env.FORCE === 'true';
const DRY = args.has('--dry-run');
const HTML_FILE = [...args].find((a) => a.endsWith('.html'));

// ---------- час у Києві ----------
export function kyivParts(date = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('uk-UA', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return { day: `${p.day}.${p.month}.${p.year}`, hour: Number(p.hour), minute: Number(p.minute) };
}

// ---------- стан ----------
function loadState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; }
}
function saveState(s) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2) + '\n');
}

// ---------- чи час перевіряти ----------
export function needCheck(state, now = new Date()) {
  const k = kyivParts(now);
  const mins = k.hour * 60 + k.minute;
  if (mins < WINDOW_START || mins > WINDOW_END) {
    return { ok: false, why: `поза вікном 12:00–23:30 (${k.hour}:${String(k.minute).padStart(2, '0')})` };
  }
  const changedToday = state.lastChangeDay === k.day;
  const interval = changedToday ? SLOW_MIN : (k.hour >= FAST_FROM ? FAST_MIN : SLOW_MIN);
  if (!state.lastCheckAt) return { ok: true, interval };
  const sinceMin = (now - new Date(state.lastCheckAt)) / 60000;
  if (sinceMin + TOLERANCE_MIN < interval) {
    return { ok: false, why: `минуло ${Math.round(sinceMin)} хв, інтервал ${interval} хв` };
  }
  return { ok: true, interval };
}

// ---------- парсинг ----------
const norm = (s) => s.replace(/\s+/g, ' ').trim();

// Рядок таблиці -> масив клітинок з урахуванням colspan
function expandRow($, tr) {
  const out = [];
  $(tr).children('th,td').each((_, c) => {
    const $c = $(c);
    $c.find('br').replaceWith(', ');
    const text = norm($c.text());
    const span = Math.max(1, parseInt($c.attr('colspan') || '1', 10));
    for (let i = 0; i < span; i++) out.push(text);
  });
  return out;
}

export function parse(html, queue = QUEUE) {
  const $ = cheerio.load(html);
  const dateRe = /^\d{2}\.\d{2}\.\d{4}$/;
  const queueRe = /^\d\.\d$/;

  for (const table of $('table').toArray()) {
    const rows = $(table).find('tr').toArray().map((tr) => expandRow($, tr));

    // рядок заголовка, де є підчерги 1.1 … 6.2
    const header = rows.find((r) => r.filter((c) => queueRe.test(c)).length >= 2);
    if (!header) continue;
    const col = header.findIndex((c) => c === queue);
    if (col < 0) continue;
    // позиція черги серед підчерг (рахуючи від першої підчерги)
    const firstQ = header.findIndex((c) => queueRe.test(c));
    const offset = col - firstQ;

    const values = {};
    for (const r of rows) {
      const di = r.findIndex((c) => dateRe.test(c));
      if (di < 0) continue;
      const v = r[di + 1 + offset];
      if (v !== undefined) values[r[di]] = v || '—';
    }
    if (Object.keys(values).length) {
      const updated = (norm($('body').text()).match(/Оновлено:\s*([\d.]+\s+[\d:]+)/) || [])[1] || null;
      return { values, updated };
    }
  }
  throw new Error(`Не знайшов таблицю з чергою ${queue}. Можливо, сторінка рендериться JavaScript-ом або змінилась розмітка.`);
}

// ---------- Slack ----------
async function sendSlack(text) {
  if (DRY || !WEBHOOK) {
    console.log(`[Slack${DRY ? ' dry-run' : ', немає SLACK_WEBHOOK_URL'}]\n${text}`);
    return;
  }
  const res = await fetch(WEBHOOK, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }),
  });
  if (!res.ok) throw new Error(`Slack ${res.status}: ${await res.text()}`);
}

function formatMessage({ values, updated }, prev, first) {
  const lines = Object.entries(values).map(([d, v]) => {
    const mark = !first && prev[d] !== v ? ' 🔄' : '';
    return `• *${d}*: ${v}${mark}`;
  });
  return [
    `⚡ *Черга ${QUEUE}* — ${first ? 'поточний графік' : 'графік змінився'}`,
    ...lines,
    updated ? `_Оновлено на сайті: ${updated}_` : null,
    `<${URL}|Відкрити сайт>`,
  ].filter(Boolean).join('\n');
}

// ---------- main ----------
async function main() {
  const state = loadState();
  const now = new Date();

  if (!FORCE && !HTML_FILE) {
    const n = needCheck(state, now);
    if (!n.ok) { console.log(`Пропуск: ${n.why}`); return; }
  }

  let html;
  if (HTML_FILE) {
    html = fs.readFileSync(HTML_FILE, 'utf8');
  } else {
    const res = await fetch(URL, {
      headers: { 'User-Agent': 'Mozilla/5.0 (roe-monitor; GitHub Actions)', 'Accept-Language': 'uk' },
    });
    if (!res.ok) throw new Error(`Сайт відповів ${res.status}`);
    html = await res.text();
  }

  const data = parse(html);
  console.log('Знайдено:', data);

  const prev = state.values || {};
  const first = !state.values;
  // порівнюємо лише дати, які є і зараз, і були раніше, плюс нові дати
  const changed = first || Object.entries(data.values).some(([d, v]) => prev[d] !== v);

  if (changed) {
    await sendSlack(formatMessage(data, prev, first));
    if (!first) state.lastChangeDay = kyivParts(now).day;
  } else {
    console.log('Змін немає.');
  }

  if (!HTML_FILE) {
    state.values = data.values;
    state.updated = data.updated;
    state.lastCheckAt = now.toISOString();
    saveState(state);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
