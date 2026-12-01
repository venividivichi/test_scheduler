// Моніторинг свіжості наборів даних data.gov.ua і сповіщення в Slack.
// Пише, коли набір застаріває (🟡/🔴) або знову оновився (✅),
// і раз на день нагадує про ті, що досі застарілі.
// Запускається з GitHub Actions (.github/workflows/datasets.yml).

import fs from 'node:fs';

const API = 'https://data.gov.ua/api/3/action/package_show';
const WEBHOOK = process.env.SLACK_WEBHOOK_URL;
const STATE_FILE = process.env.DATASETS_STATE_FILE || 'datasets-state.json';
const TZ = 'Europe/Kyiv';

const WARNING_HOURS = 30; // 🟡 попередження
const ALERT_HOURS = 36; // 🔴 тривога (1.5 дня)
const REMINDER_FROM_HOUR = 10; // щоденне нагадування — не раніше 10:00 за Києвом
const ERRORS_BEFORE_REPORT = 2; // одиничний збій API не репортимо

export const DATASETS = [
  { id: '59f1b577-198c-403f-9b1a-39e4d6ab12e9', name: 'Особи, які переховуються від правоохоронних органів' },
  { id: '44a87652-d6e3-45c6-b9be-1cc151d725f8', name: 'Особи, які не можуть надати про себе відомості' },
  { id: 'weaponswanted', name: 'Викрадена, втрачена зброя' },
  { id: 'licplatewanted', name: 'Дані з підсистеми «Гарпун»' },
  { id: 'a3c1b234-bb21-430f-95e7-77f3b8c6ba81', name: 'Особи, зниклі безвісти' },
  { id: 'ac1a3a9d-512b-446b-9b0c-1383d38ce474', name: 'Транспортні засоби у розшуку' },
  { id: '30b67898-1968-4d99-8058-298b56f22bff', name: 'Викрадені, втрачені мобільні телефони' },
];

const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');

// ---------- час ----------
function kyiv(date) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('uk-UA', {
      timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    }).formatToParts(date).map((x) => [x.type, x.value]),
  );
  return { day: `${p.day}.${p.month}.${p.year}`, hour: Number(p.hour), text: `${p.day}.${p.month} ${p.hour}:${p.minute}` };
}

// CKAN віддає UTC без суфікса 'Z'
export const parseCkanDate = (s) => new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);

export function classify(modified, now) {
  const hours = (now - modified) / 3600000;
  const status = hours >= ALERT_HOURS ? 'alert' : hours >= WARNING_HOURS ? 'warning' : 'ok';
  return { status, hours };
}

// ---------- рішення: що слати і який новий стан ----------
// results: [{ id, name, modified?: Date, error?: string }]
// state:   { datasets: { [id]: { status, modified, errors } }, lastReminderDay }
export function evaluate(state = {}, results, now) {
  const prev = state.datasets || {};
  const k = kyiv(now);
  const datasets = {};
  const changes = []; // { r, from, to }
  const failed = []; // результати, що не перевіряються вже ERRORS_BEFORE_REPORT разів поспіль
  const current = []; // { r, status, hours }

  for (const r of results) {
    const p = prev[r.id] || { status: 'ok' };
    if (r.error) {
      const errors = (p.errors || 0) + 1;
      datasets[r.id] = { ...p, errors };
      if (errors === ERRORS_BEFORE_REPORT) failed.push(r);
      // без свіжих даних судимо за останньою відомою датою
      if (p.modified) current.push({ r, ...classify(new Date(p.modified), now), stale: true });
      continue;
    }
    const c = classify(r.modified, now);
    datasets[r.id] = { status: c.status, modified: r.modified.toISOString() };
    current.push({ r, ...c });
    if (c.status !== p.status) changes.push({ r, from: p.status, to: c.status, hours: c.hours });
  }

  const problems = current.filter((x) => x.status !== 'ok');
  let kind = null;
  if (changes.length || failed.length) kind = 'change';
  else if (problems.length && state.lastReminderDay !== k.day && k.hour >= REMINDER_FROM_HOUR) kind = 'reminder';

  const next = { datasets, lastReminderDay: state.lastReminderDay };
  // після будь-якого повідомлення з проблемами наступне нагадування — завтра
  if (kind && problems.length) next.lastReminderDay = k.day;

  return { kind, changes, failed, problems, current, next };
}

// ---------- форматування ----------
const ICON = { ok: '✅', warning: '🟡', alert: '🔴' };
const link = (r) => `<https://data.gov.ua/dataset/${r.id}|${r.name}>`;
const fmtDate = (d) => kyiv(d).text;
function age(hours) {
  return hours >= 48 ? `${Math.floor(hours / 24)} дн` : `${Math.round(hours)} год`;
}

export function formatMessage({ kind, changes, failed, problems, current }, now) {
  const lines = [`📊 *data.gov.ua* — ${kind === 'reminder' ? 'досі не оновлено' : 'зміна статусу'}`];
  if (kind === 'reminder') {
    for (const x of problems) {
      lines.push(`${ICON[x.status]} ${link(x.r)} — не оновлювався ${age(x.hours)} (з ${fmtDate(new Date(now - x.hours * 3600000))})`);
    }
  } else {
    for (const { r, to, hours } of changes) {
      lines.push(to === 'ok'
        ? `✅ ${link(r)} — знову оновлюється (${fmtDate(r.modified)})`
        : `${ICON[to]} ${link(r)} — не оновлювався ${age(hours)} (з ${fmtDate(r.modified)})`);
    }
    for (const r of failed) lines.push(`⚠️ ${link(r)} — не вдається перевірити: ${r.error}`);
    const others = problems.filter((x) => !changes.some((c) => c.r.id === x.r.id));
    if (others.length) {
      lines.push('', '_Досі застарілі:_');
      for (const x of others) lines.push(`${ICON[x.status]} ${link(x.r)} — ${age(x.hours)}`);
    }
  }
  const okCount = current.filter((x) => x.status === 'ok').length;
  lines.push('', `_Без проблем: ${okCount} з ${DATASETS.length}_`);
  return lines.join('\n');
}

// ---------- мережа ----------
async function fetchDataset(d) {
  try {
    const res = await fetch(`${API}?id=${encodeURIComponent(d.id)}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    if (!j.success || !j.result?.metadata_modified) throw new Error('API повернув помилку');
    return { ...d, modified: parseCkanDate(j.result.metadata_modified) };
  } catch (e) {
    return { ...d, error: e.message };
  }
}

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

// ---------- main ----------
async function main() {
  let state = {};
  try { state = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch {}
  const now = new Date();

  const results = await Promise.all(DATASETS.map(fetchDataset));
  for (const r of results) {
    console.log(r.error
      ? `⚠️ ${r.name}: ${r.error}`
      : `${ICON[classify(r.modified, now).status]} ${r.name}: ${fmtDate(r.modified)} (${age(classify(r.modified, now).hours)} тому)`);
  }

  const e = evaluate(state, results, now);
  if (e.kind) await sendSlack(formatMessage(e, now));
  else console.log('Сповіщення не потрібне.');

  if (!DRY) fs.writeFileSync(STATE_FILE, JSON.stringify(e.next, null, 2) + '\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
