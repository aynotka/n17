// Загрузчик кадров из Blender (public/frames, см. tools/render/pack.py).
// Порции — обычные скрипты с data-URI: так всё работает и с диска, и на хостинге.
// Грузим сначала порции рядом с текущим местом, остальные — по очереди в фоне.

// варианты (свет, фон) — public/frames/manifest.js; выбранный берём из адреса ?v= или из прошлого выбора
const VARS = window.N17_VARIANTS || {};
const keys = Object.keys(VARS);
let saved = null;
try { saved = localStorage.getItem('n17-variant'); } catch { /* приватный режим */ }
const asked = new URLSearchParams(location.search).get('v') || saved;
export const variant = keys.includes(asked) ? asked : keys[0];
export const variants = keys.map((k) => ({ key: k, label: VARS[k].label }));
const M = VARS[variant];
const store = {};      // серия → массив Image (или undefined, пока не загружено)
const requested = new Set();
let queue = [];
let active = 0;
const PARALLEL = 2;

export const available = Boolean(M);
export const size = !M ? null : (!M.sizes.hd || window.innerWidth < 820 || (navigator.deviceMemory && navigator.deviceMemory <= 4) ? 'sd' : 'hd');
export const step = M ? M.step : 24;        // кадров пролёта между соседними слайдами
export const printFps = M ? M.printFps : 24; // печать длится одинаково при любом числе кадров
export const aspect = M ? M.sizes[size][0] / M.sizes[size][1] : 1.6;
export const count = (seq) => (M ? M.seq[seq] || 0 : 0);

let onLoad = () => {};
export function onFrame(fn) { onLoad = fn; }

// порция вызывает N17F(серия, начало, [data-URI…])
window.N17F = (seq, start, uris) => {
  const list = (store[seq] ||= []);
  uris.forEach((src, i) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { list[start + i] = img; onLoad(seq, start + i); };
    img.src = src;
  });
};

function pump() {
  while (active < PARALLEL && queue.length) {
    const key = queue.shift();
    const [seq, n] = key.split(':');
    active++;
    const s = document.createElement('script');
    s.src = `frames/${variant}/${size}/${seq}-${String(n).padStart(2, '0')}.js`;
    s.onload = s.onerror = () => { active--; s.remove(); pump(); };
    document.head.append(s);
  }
}

// просим кадры: ближайшие порции — в начало очереди
export function want(seq, frame, spread = 2) {
  if (!M || !M.seq[seq]) return;
  const chunks = Math.ceil(M.seq[seq] / M.chunk);
  const c = Math.max(0, Math.min(chunks - 1, Math.floor(frame / M.chunk)));
  const order = [];
  for (let d = 0; d <= spread; d++) {
    if (c + d < chunks) order.push(c + d);
    if (d && c - d >= 0) order.push(c - d);
  }
  // нужные сейчас порции — в начало очереди, даже если уже ждали там своей очереди
  const keys = order.map((n) => `${seq}:${n}`).filter((k) => !requested.has(k) || queue.includes(k));
  keys.forEach((k) => requested.add(k));
  queue = [...keys, ...queue.filter((k) => !keys.includes(k))];
  pump();
}

// кадры на пути от a к b — по порядку и в начало очереди (чтобы камера не ждала)
export function wantRange(seq, a, b) {
  if (!M || !M.seq[seq]) return;
  const last = Math.ceil(M.seq[seq] / M.chunk) - 1;
  const ca = Math.max(0, Math.min(last, Math.floor(a / M.chunk)));
  const cb = Math.max(0, Math.min(last, Math.floor(b / M.chunk)));
  const dir = cb >= ca ? 1 : -1;
  const keys = [];
  for (let c = ca; c !== cb + dir; c += dir) {
    const k = `${seq}:${c}`;
    if (!requested.has(k) || queue.includes(k)) keys.push(k);
  }
  keys.forEach((k) => requested.add(k));
  queue = [...keys, ...queue.filter((k) => !keys.includes(k))];
  pump();
}

// загружен ли кадр
export function has(seq, i) {
  const list = store[seq];
  return Boolean(list && list[Math.round(i)]);
}

// всё остальное — в фоне, после первых кадров
export function wantAll(seq) {
  if (!M || !M.seq[seq]) return;
  const chunks = Math.ceil(M.seq[seq] / M.chunk);
  for (let n = 0; n < chunks; n++) {
    const k = `${seq}:${n}`;
    if (!requested.has(k)) { requested.add(k); queue.push(k); }
  }
  pump();
}

// служебное: ?bg=имя — вместо кадров пролёта показать одну картинку (frames/preview/имя.js), для сравнения вариантов рендера
let override = null;
const bgName = new URLSearchParams(location.search).get('bg');
if (bgName) {
  const sc = document.createElement('script');
  sc.src = `frames/preview/${bgName}.js`;
  sc.onload = () => { const img = new Image(); img.onload = () => { override = img; }; img.src = window.N17_BG; };
  document.head.append(sc);
}

// ближайший загруженный кадр к нужному (пока грузится — показываем соседний)
export function get(seq, i) {
  if (override && seq === 't') return override;
  const list = store[seq];
  if (!list) return null;
  i = Math.round(i);
  for (let d = 0; d < 64; d++) {
    if (list[i - d]) return list[i - d];
    if (list[i + d]) return list[i + d];
  }
  return null;
}

export function choose(key) {
  try { localStorage.setItem('n17-variant', key); } catch { /* не страшно */ }
  const u = new URL(location.href);
  u.searchParams.set('v', key);
  location.href = u.toString();
}
