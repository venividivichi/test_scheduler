import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from '../check.js';

const html = fs.readFileSync(new URL('./sample.html', import.meta.url), 'utf8');

const r = parse(html, '3.1');
assert.deepEqual(r.values, {
  '28.11.2026': '12:00 - 14:00, 20:00 - 22:00',
  '29.11.2026': 'Очікується',
});
assert.equal(r.updated, '28.11.2026 17:30');

assert.equal(parse(html, '3.2').values['28.11.2026'], '14:00 - 16:00');
assert.equal(parse(html, '1.1').values['28.11.2026'], '08:00 - 10:00');

console.log('OK', r);

// ---- розклад (Київ, зима UTC+2; cron о :07 і :37) ----
import { needCheck } from '../check.js';
const at = (hhmm) => new Date(`2026-11-28T${hhmm}:00+02:00`);
const ago = (d, m) => new Date(d - m * 60000).toISOString();
const ok = (state, t) => needCheck(state, at(t)).ok;

assert.equal(ok({}, '11:37'), false);                                   // до 12:00
assert.equal(ok({}, '12:07'), true);                                    // перший запуск
assert.equal(ok({}, '23:37'), true);                                    // останній запуск ~23:30
assert.equal(ok({}, '23:50'), false);                                   // після вікна
assert.equal(ok({ lastCheckAt: ago(at('14:37'), 30) }, '14:37'), false); // вдень раз на 60
assert.equal(ok({ lastCheckAt: ago(at('15:07'), 60) }, '15:07'), true);
assert.equal(ok({ lastCheckAt: ago(at('15:07'), 52) }, '15:07'), true);  // запізнення cron — допуск
assert.equal(ok({ lastCheckAt: ago(at('19:37'), 30) }, '19:37'), true);  // після 19 — кожні 30 хв
assert.equal(ok({ lastCheckAt: ago(at('19:37'), 30), lastChangeDay: '28.11.2026' }, '19:37'), false); // після зміни — 60 хв
assert.equal(ok({ lastCheckAt: ago(at('20:07'), 60), lastChangeDay: '28.11.2026' }, '20:07'), true);
assert.equal(ok({ lastCheckAt: ago(at('19:37'), 30), lastChangeDay: '27.11.2026' }, '19:37'), true);  // вчорашня зміна не рахується
console.log('Розклад OK');
