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

// ---- розклад (Київ, зима UTC+2) ----
import { needCheck } from '../check.js';
const at = (hhmm) => new Date(`2026-11-28T${hhmm}:00+02:00`);
const ago = (d, m) => new Date(d - m * 60000).toISOString();

assert.equal(needCheck({}, at('11:30')).ok, false);                       // до 12:00
assert.equal(needCheck({}, at('23:15')).ok, false);                       // після 23:00
assert.equal(needCheck({}, at('12:00')).ok, true);                        // перший запуск
assert.equal(needCheck({ lastCheckAt: ago(at('14:15'), 15) }, at('14:15')).ok, false); // вдень раз на 60
assert.equal(needCheck({ lastCheckAt: ago(at('14:58'), 58) }, at('14:58')).ok, true);  // допуск 3 хв
assert.equal(needCheck({ lastCheckAt: ago(at('19:30'), 15) }, at('19:30')).ok, true);  // після 19 — 15 хв
assert.equal(needCheck({ lastCheckAt: ago(at('19:30'), 15), lastChangeDay: '28.11.2026' }, at('19:30')).ok, false); // після зміни — 60 хв
assert.equal(needCheck({ lastCheckAt: ago(at('20:30'), 60), lastChangeDay: '28.11.2026' }, at('20:30')).ok, true);
assert.equal(needCheck({ lastCheckAt: ago(at('19:30'), 15), lastChangeDay: '27.11.2026' }, at('19:30')).ok, true);  // вчорашня зміна не рахується
console.log('Розклад OK');
