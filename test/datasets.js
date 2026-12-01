import assert from 'node:assert/strict';
import { evaluate, formatMessage, parseCkanDate, classify } from '../datasets.js';

const at = (s) => new Date(`${s}+02:00`); // київський час, зима
const hoursAgo = (now, h) => new Date(now - h * 3600000);
const A = { id: 'a', name: 'Набір A' };
const B = { id: 'b', name: 'Набір B' };

// CKAN-дата без 'Z' — це UTC
assert.equal(parseCkanDate('2026-12-01T06:16:54.084802').toISOString(), '2026-12-01T06:16:54.084Z');
assert.equal(classify(hoursAgo(at('2026-12-01T12:00'), 29), at('2026-12-01T12:00')).status, 'ok');
assert.equal(classify(hoursAgo(at('2026-12-01T12:00'), 31), at('2026-12-01T12:00')).status, 'warning');
assert.equal(classify(hoursAgo(at('2026-12-01T12:00'), 40), at('2026-12-01T12:00')).status, 'alert');

// 1. перший запуск: шлемо лише про проблемні
let now = at('2026-12-01T12:00');
let e = evaluate({}, [{ ...A, modified: hoursAgo(now, 2) }, { ...B, modified: hoursAgo(now, 400) }], now);
assert.equal(e.kind, 'change');
assert.deepEqual(e.changes.map((c) => [c.r.id, c.to]), [['b', 'alert']]);
assert.equal(e.next.lastReminderDay, '01.12.2026');
let msg = formatMessage(e, now);
assert.match(msg, /🔴 <https:\/\/data\.gov\.ua\/dataset\/b\|Набір B> — не оновлювався 16 дн/);
assert.match(msg, /Без проблем: 1 з 7/);

// 2. наступна перевірка того ж дня — тиша
let state = e.next;
now = at('2026-12-01T14:00');
e = evaluate(state, [{ ...A, modified: hoursAgo(now, 4) }, { ...B, modified: hoursAgo(now, 402) }], now);
assert.equal(e.kind, null);

// 3. наступного дня до 10:00 — тиша, після 10:00 — одне нагадування
state = e.next;
now = at('2026-12-02T08:00');
e = evaluate(state, [{ ...A, modified: hoursAgo(now, 1) }, { ...B, modified: hoursAgo(now, 420) }], now);
assert.equal(e.kind, null);
now = at('2026-12-02T10:30');
e = evaluate(e.next, [{ ...A, modified: hoursAgo(now, 1) }, { ...B, modified: hoursAgo(now, 422) }], now);
assert.equal(e.kind, 'reminder');
assert.match(formatMessage(e, now), /досі не оновлено/);
now = at('2026-12-02T12:30');
e = evaluate(e.next, [{ ...A, modified: hoursAgo(now, 1) }, { ...B, modified: hoursAgo(now, 424) }], now);
assert.equal(e.kind, null);

// 4. набір B оновився — повідомлення ✅
now = at('2026-12-02T14:30');
e = evaluate(e.next, [{ ...A, modified: hoursAgo(now, 1) }, { ...B, modified: hoursAgo(now, 0.5) }], now);
assert.equal(e.kind, 'change');
assert.deepEqual(e.changes.map((c) => [c.r.id, c.to]), [['b', 'ok']]);
assert.match(formatMessage(e, now), /✅ .*Набір B.* — знову оновлюється/);

// 5. 🟡 → 🔴 теж зміна
state = { datasets: { a: { status: 'warning', modified: hoursAgo(now, 33).toISOString() } } };
e = evaluate(state, [{ ...A, modified: hoursAgo(now, 37) }], now);
assert.deepEqual(e.changes.map((c) => [c.from, c.to]), [['warning', 'alert']]);

// 6. збій API: перший — тиша, другий поспіль — ⚠️, третій — знову тиша
state = { datasets: { a: { status: 'ok', modified: hoursAgo(now, 2).toISOString() } }, lastReminderDay: '02.12.2026' };
e = evaluate(state, [{ ...A, error: 'HTTP 503' }], now);
assert.equal(e.kind, null);
e = evaluate(e.next, [{ ...A, error: 'HTTP 503' }], now);
assert.equal(e.kind, 'change');
assert.match(formatMessage(e, now), /⚠️ .*Набір A.* — не вдається перевірити: HTTP 503/);
e = evaluate(e.next, [{ ...A, error: 'HTTP 503' }], now);
assert.equal(e.kind, null);
// після відновлення лічильник помилок скидається
e = evaluate(e.next, [{ ...A, modified: hoursAgo(now, 3) }], now);
assert.equal(e.next.datasets.a.errors, undefined);

console.log('Datasets OK');
