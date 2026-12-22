import * as frames from './frames.js';
import { createGlass } from './glass.js';
import { layouts, rectAt, grid, RAIL_W, MARGIN, isPhone } from './layout.js';
import { initCalc } from './calc.js';
import { initChat } from './chat.js';
import { LINKS, OFFICE, QR_TARGET, PRODUCTS, COURSES, ABOUT, SHOP, PRINTER_IMG, SHOP_PRINTER_IMG } from './config.js';

const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const STEP = frames.step;          // кадров пролёта между слайдами (из списка кадров)
const PRINT_FPS = frames.printFps; // печать длится одинаково при любом числе кадров

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const damp = (cur, goal, lambda, dt) => cur + (goal - cur) * (1 - Math.exp(-lambda * dt));

/* ---------- состояние ---------- */

const app = {
  sp: 0,          // сглаженная позиция прокрутки в слайдах: 0 — первый, 5 — последний
  spGoal: 0,
  product: 0,
  carPos: 0,      // карусель принтеров: текущая позиция в кадрах (растёт — поворот против часовой)
  carGoal: 0,
  carFrom: 0,
  carT0: 0,
  carDur: 1,
  carLoaded: false,
  printT: -1,     // секунды с начала печати, -1 — не начата
  printFrom: 1,   // откуда подъехали к печати: 1 — со стороны магазина (печать с нуля), -1 — со стороны расчёта
  phase: 'idle',
  mx: 0, my: 0,   // мышь, -1…1
  px: 0, py: 0,
};

/* ---------- содержимое панелей ---------- */

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function initLists() {

  // магазин: мини-каталоги с картинками
  const tile = (name, price, img) => el('li', { className: 'tile' },
    el('img', { src: img, alt: '', loading: 'lazy', decoding: 'async' }),
    el('b', { textContent: name }), el('em', { textContent: price }));
  $('sellList').append(...SHOP.map((t) => tile(t.name, t.price, t.img)));
  $('printerList').append(...PRODUCTS.map((p, i) => tile(p.name.replace(' — сборка на заказ', ' на заказ'), p.price, (SHOP_PRINTER_IMG || PRINTER_IMG)[i])));
  $('printersBtn').href = LINKS.shop;
  $('allPrintersBtn').href = LINKS.shop;

  // о нас
  $('aboutText').textContent = ABOUT;
  $('coursesLink').textContent = `Курсы печати и моделирования — ${COURSES.length}`;

  // материалы и цены

  // ссылки
  $('shopBtn').href = LINKS.shop;
  $('suppliesBtn').href = LINKS.supplies;
  document.querySelectorAll('[data-courses]').forEach((a) => { a.href = LINKS.courses; });
  $('mapBtn').href = LINKS.map;
  $('railTelegram').href = LINKS.telegram;

  // контакты
  const link = (href, text) => el('a', { href, textContent: text, target: '_blank', rel: 'noopener' });
  const strip = (url) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const rows = [
    ['Telegram', link(LINKS.telegram, strip(LINKS.telegram))],
    ['ВКонтакте', link(LINKS.vk, strip(LINKS.vk))],
    ['Почта', el('a', { href: `mailto:${LINKS.email}`, textContent: LINKS.email })],
    ['Телефон', el('a', { href: `tel:${LINKS.phone.replace(/[^+\d]/g, '')}`, textContent: LINKS.phone })],
  ];
  for (const [k, v] of rows) $('labelRows').append(el('dt', { textContent: k }), el('dd', {}, v));
  $('officeText').textContent = OFFICE.address;
  $('officeHours').textContent = OFFICE.hours.replace(/,.*/, '');
  $('officeHours2').textContent = OFFICE.hours;
  $('officeHow').textContent = OFFICE.howTo;
  $('modelCredit').append(
    'Принтер на кадрах — Voron 2.4, сборка ', link('https://github.com/Rajonex/Enderon', 'Enderon'), ' (Rajonex, GPL-3.0) по проекту ',
    link('https://github.com/VoronDesign/Voron-2', 'VoronDesign'), '. Ender-3 — ', link('https://github.com/Creality3DPrinting/Ender-3', 'CAD Creality'), ' (GPL-3.0). Фото в магазине — Wikimedia Commons и Flickr (CC0, CC BY, CC BY-SA), ', link('img/shop/CREDITS.txt', 'авторы'), '.');

  if (window.qrcode) {
    const qr = window.qrcode(0, 'M');
    qr.addData(QR_TARGET);
    qr.make();
    $('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
  }
  $('productDots').append(...PRODUCTS.map(() => el('i')));
}

function showProduct(step, secPerTurn = 1.5) {
  const n = PRODUCTS.length;
  app.product = (((app.product + step) % n) + n) % n;
  const p = PRODUCTS[app.product];
  $('productCount').textContent = `${app.product + 1} из ${n}`;
  $('productName').textContent = p.name;
  $('productLine').textContent = p.line;
  $('productPrice').textContent = p.price;
  $('productSpecs').replaceChildren(...p.specs.map((s) => el('li', { textContent: s })));
  $('productDots').querySelectorAll('i').forEach((d, i) => d.classList.toggle('is-on', i === app.product));
  // галерея: общий вид и два крупных плана того же снимка
  const img = PRINTER_IMG[app.product];
  const crops = p.crops || ['55% 35%', '50% 82%'];
  $('productGallery').replaceChildren(...['main', 'top', 'low'].map((v, i) => {
    const im = el('img', { src: img, alt: '', className: `gallery__${v}`, decoding: 'async' });
    if (i) im.style.objectPosition = crops[i - 1];
    return im;
  }));
  // карусель: вперёд — стол поворачивается против часовой стрелки на одну позицию
  // поворот стола — за фиксированное время с плавным разгоном и торможением (не рывком)
  if (step && CAR) {
    app.carFrom = app.carPos;
    app.carGoal += step * CAR;
    app.carT0 = performance.now();
    app.carDur = Math.max(0.8, secPerTurn * Math.abs(app.carGoal - app.carFrom) / CAR);
    const loop = 3 * CAR;
    frames.wantRange('c', ((app.carFrom % loop) + loop) % loop, ((app.carGoal % loop) + loop) % loop);
  }
}

function initNav() {
  $('prevBtn').addEventListener('click', () => showProduct(-1));
  $('nextBtn').addEventListener('click', () => showProduct(1));
  window.addEventListener('keydown', (e) => {
    if (Math.round(app.spGoal) !== 3 || e.target.closest('input, textarea')) return;
    if (e.key === 'ArrowLeft') showProduct(-1);
    if (e.key === 'ArrowRight') showProduct(1);
  });
  let startX = null;
  window.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
  window.addEventListener('touchend', (e) => {
    if (startX === null || Math.round(app.spGoal) !== 3) return;
    const dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 60) showProduct(dx < 0 ? 1 : -1);
    startX = null;
  }, { passive: true });
  $('replayBtn').addEventListener('click', () => { app.printT = 0; });
}

/* ---------- панели ---------- */

const panels = { A: $('pA'), B: $('pB'), C: $('pC'), D: $('pD') };
const pages = Object.fromEntries(Object.entries(panels).map(([k, p]) => [k, [...p.querySelectorAll('.page')]]));
const slides = [...document.querySelectorAll('.slide')];
const railLinks = [...document.querySelectorAll('.rail__nav a')];
const CONTENT_IDS = ['about', 'calc', 'print', 'shop', 'filament', 'hello']; // по номеру содержимого (кадров)
let L = [];
let W = 0;
let H = 0;

function resize() {
  W = window.innerWidth;
  H = window.innerHeight;
  L = layouts(W, H);
  if (gridEl.classList.contains('is-on')) drawGrid();
  // страница каждого слайда — ровно по размеру своей панели на этом слайде: текст не переливается при перетекании
  for (const [k, list] of Object.entries(pages)) {
    for (const page of list) {
      const r = L[+page.dataset.s][k];
      page.style.width = `${r.w}px`;
      page.style.height = `${r.h}px`;
    }
  }
}

// порядок на странице обратный: первым идёт слайд 5 (приветствие), последним 0 («О нас»).
// app.sp / app.spGoal — номер содержимого (0 — главная … 5 — контакты), кадры и панели считаются по нему.
const LAST = 5;
function readScroll() {
  const pos = Math.min(slides.length - 1, Math.max(0, window.scrollY / (slides[0].offsetHeight || window.innerHeight)));
  app.spGoal = LAST - pos;
}

const railEl = document.querySelector('.rail');
const brandEl = document.querySelector('.brand');

// сетка поверх сайта: клавиша G
const gridEl = document.createElement('div');
gridEl.id = 'gridOverlay';
document.body.append(gridEl);
function drawGrid() {
  const g = grid(W, H);
  gridEl.replaceChildren();
  for (let c = 0; c < 12; c++) {
    const x = g.l + c * (g.cw + 16);
    gridEl.append(Object.assign(document.createElement('i'), { style: `left:${x}px;top:${g.t}px;width:${g.cw}px;height:${g.b - g.t}px` }));
  }
  for (let r = 0; r <= 8; r++) {
    const y = r === 8 ? g.b : g.t + r * (g.rh + 16);
    gridEl.append(Object.assign(document.createElement('b'), { style: `left:${g.l}px;top:${y}px;width:${g.r - g.l}px` }));
  }
}
window.addEventListener('keydown', (e) => {
  if ((e.key === 'g' || e.key === 'п') && !e.target.closest('input, textarea')) { drawGrid(); gridEl.classList.toggle('is-on'); }
});
if (new URLSearchParams(location.search).has('grid')) gridEl.classList.add('is-on');
const glassRects = [];
const glassEls = [];
const veils = [];
function layoutPanels() {
  glassRects.length = 0;
  glassEls.length = 0;
  veils.length = 0;
  // магазин: мягкая полоса размытия снизу экрана
  const shopV = clamp01(1 - Math.abs(app.sp - 4) * 5);
  if (shopV > 0.01 && !isPhone(W, H)) veils.push({ x: 0, y: H - 90, w: W, h: 120, a: shopV * 0.8 });
  const phone = isPhone(W, H);
  // верхняя надпись: на первом слайде её нет (там крупный N17), со второго плавно появляется
  const brandA = clamp01((4 - app.sp) * 2.5) * clamp01(Math.abs(app.sp - 1) * 2.5); // нет на первых двух слайдах и на расчёте (там общая панель во весь экран)
  if (brandEl) { brandEl.style.opacity = brandA; brandEl.style.visibility = brandA < 0.01 ? 'hidden' : 'visible'; }
  const rb = railEl.getBoundingClientRect(); // меню — компактная капсула по центру, стекло по её габаритам
  glassRects.push(phone ? { x: 10, y: H - 74, w: W - 20, h: 64, r: 30 } : { x: rb.left, y: rb.top, w: rb.width, h: rb.height, r: 36 });
  for (const [k, panel] of Object.entries(panels)) {
    const r = rectAt(L, k, app.sp);
    panel.style.transform = `translate(${r.x}px, ${r.y}px)`;
    panel.style.width = `${r.w}px`;
    panel.style.height = `${r.h}px`;
    panel.style.borderRadius = `${r.r}px`;
    panel.style.visibility = r.w < 2 ? 'hidden' : 'visible';
    panel.classList.toggle('is-dot', r.w < 110); // панель-кружок в переходе: текст в неё не влезает — прячем, а не ломаем в столбик
    panel.classList.toggle('is-bare', r.g < 0.5); // без стекла — без обрезки по краю (иначе срезаются глифы)
    // g — сколько стекла (на приветствии 0); проявляется к концу перехода, когда панель уже почти на месте
    if (r.w >= 2 && r.g > 0.002) glassRects.push({ ...r, a: r.g });
    for (const page of pages[k]) {
      // текст без стекла — под ним растушёванное размытие по габаритам самого текста
      if (r.g < 0.5 && +page.style.opacity > 0.02 && veils.length < 4) {
        let x1 = 1e9, y1 = 1e9, x2 = -1e9, y2 = -1e9;
        for (const c of page.children) {
          if (c.matches('[data-glass-el]')) continue;
          const b = c.getBoundingClientRect();
          if (b.width < 1) continue;
          x1 = Math.min(x1, b.left); y1 = Math.min(y1, b.top); x2 = Math.max(x2, b.right); y2 = Math.max(y2, b.bottom);
        }
        if (x2 > x1) veils.push({ x: x1, y: y1, w: x2 - x1, h: y2 - y1, a: (1 - r.g) * +page.style.opacity });
      }
      if (+page.style.opacity > 0.02) {
        for (const g of page.querySelectorAll('[data-glass-el]')) {
          const b = g.getBoundingClientRect();
          if (b.width > 2) glassEls.push({ x: b.left, y: b.top, w: b.width, h: b.height, r: b.height / 2, a: +page.style.opacity });
        }
      }
      const o = clamp01(1 - Math.abs(app.sp - +page.dataset.s) * 5); // текст гаснет раньше, чем панель начнёт сжиматься
      page.style.opacity = o;
      page.classList.toggle('is-on', o > 0.01);
      page.inert = o < 0.6;
    }
  }
  // стрелки витрины — только на слайде магазина
  const shop = clamp01(1 - Math.abs(app.sp - 3) * 2.4);
  for (const [id, side] of [['prevBtn', -1], ['nextBtn', 1]]) {
    const b = $(id);
    const s = phone ? 46 : 56;
    const gg = grid(W, H);
    const x = phone ? (side < 0 ? 14 : W - s - 14) : (side < 0 ? gg.l + 4 * (gg.cw + 16) + 8 : gg.r - s);
    const y = phone ? H * 0.34 - s / 2 : H / 2 - s / 2;
    b.style.left = `${x}px`;
    b.style.top = `${y}px`;
    b.style.marginTop = '0';
    b.style.opacity = shop;
    b.classList.toggle('is-on', shop > 0.6);
    if (shop > 0.01) glassRects.push({ x, y, w: s, h: s, r: s / 2, a: shop });
  }
}

let lastActive = -1;
// ползунок меню плавно едет вслед за прокруткой: между пунктами — по дробной позиции слайда
const railPill = document.querySelector('.rail__pill');
let pillPos = null; // ползунок едет сразу к выбранному слайду, быстрее камеры
function movePill() {
  if (!railPill || !railLinks.length) return;
  const pos = pillPos;                             // позиция на странице: 0 — первый пункт меню
  const i = Math.max(0, Math.min(railLinks.length - 2, Math.floor(pos)));
  const t = Math.max(0, Math.min(1, pos - i));
  const a = railLinks[i];
  const b = railLinks[i + 1];
  const x = a.offsetLeft + (b.offsetLeft - a.offsetLeft) * t;
  const y = a.offsetTop + (b.offsetTop - a.offsetTop) * t;
  railPill.style.transform = `translate(${x}px, ${y}px)`;
  railPill.style.width = `${a.offsetWidth}px`;
  railPill.style.height = `${a.offsetHeight}px`;
}

function syncChrome(dt) {
  const goal = LAST - app.spGoal;
  pillPos = pillPos === null ? goal : damp(pillPos, goal, calm ? 60 : 16, dt);
  movePill();
  const active = Math.round(app.sp);
  if (active === lastActive) return;
  lastActive = active;
  const id = CONTENT_IDS[active];
  railLinks.forEach((a) => a.classList.toggle('is-current', a.hash === `#${id}`));
}

/* ---------- фон: какой кадр показать ---------- */

const PRINT_N = frames.count('p');
const CAR = frames.count('c') ? (frames.count('c') - 1) / 3 : 0; // кадров карусели на один поворот
const stagesEl = [...document.querySelectorAll('#printStages li')];
const LAYERS = 30;
// в ролике печати: до PRINT_A голова подъезжает, после PRINT_B паркуется (см. tools/render/scene.py)
const PRINT_A = 0.06;
const PRINT_B = 0.9;

function pickFrames(dt) {
  // печать: стартует, когда доехали до слайда, идёт 9 секунд, деталь остаётся.
  // Слайды идут 6→1: до печати (магазин, sp > 2) стол пустой, после (расчёт, sp < 2) деталь готова.
  // Вернулись со стороны расчёта — в пролёте деталь уже напечатана, показываем её готовой.
  if (Math.abs(app.sp - 2) >= 0.04) app.printFrom = Math.sign(app.sp - 2);
  const atPrint = Math.abs(app.sp - 2) < 0.04 && Math.round(app.spGoal) === 2;
  if (atPrint && app.printT < 0) app.printT = calm || app.printFrom < 0 ? PRINT_N / PRINT_FPS : 0;
  if (Math.abs(app.sp - 2) > 0.5) app.printT = -1;
  if (app.printT >= 0) app.printT += dt;
  const pf = app.printT < 0 ? 0 : Math.min(PRINT_N - 1, app.printT * PRINT_FPS);
  const p = PRINT_N ? clamp01((pf / (PRINT_N - 1) - PRINT_A) / (PRINT_B - PRINT_A)) : 0;
  const layer = Math.round(p * LAYERS);
  $('layerText').textContent = p >= 1 ? `Готово: ${LAYERS} слоёв` : `Слой ${layer} из ${LAYERS}`;
  $('layerBar').style.width = `${p * 100}%`;
  $('printPct').textContent = `${Math.round(p * 100)}%`;
  // этап печати: подготовка (голова подъезжает, сопло греется) → печать → готово
  const raw = PRINT_N ? pf / (PRINT_N - 1) : 0;
  const stage = app.printT < 0 ? 0 : raw < PRINT_A ? 0 : raw <= PRINT_B ? 1 : 2;
  if (stage !== app.stage) { app.stage = stage; stagesEl.forEach((li, i) => li.classList.toggle('is-on', i === stage)); }
  // наезд с искажением: растёт к середине печати и к концу возвращается в ноль — стыки с пролётами не меняются
  const near = clamp01(1 - Math.abs(app.sp - 2) / 0.04);
  app.lens = app.printT >= 0 && PRINT_N ? Math.sin(Math.PI * raw) ** 1.4 * near : 0;

  if (app.printT >= 0 && PRINT_N && Math.abs(app.sp - 2) < 0.04) {
    const img = frames.get('p', pf);
    if (img) return { a: img, b: img, mix: 0 };
  }

  // витрина: карусель принтеров — кадры поворота стола
  if (app.carPos !== app.carGoal) {
    const t = clamp01((performance.now() - app.carT0) / 1000 / app.carDur);
    const e = t * t * t * (t * (t * 6 - 15) + 10);     // плавный разгон и торможение
    app.carPos = t >= 1 ? app.carGoal : app.carFrom + (app.carGoal - app.carFrom) * e;
  }
  if (Math.abs(app.sp - 3) < 0.04 && CAR && (app.carPos % (3 * CAR)) !== 0) {
    const loop = 3 * CAR;
    const f = ((app.carPos % loop) + loop) % loop;
    const i0 = Math.floor(f);
    const a = frames.get('c', i0);
    if (a) return { a, b: frames.get('c', Math.min(i0 + 1, loop)) || a, mix: f - i0 };
  }

  const f = app.sp * STEP;
  const i = Math.floor(f);
  return { a: frames.get('t', i), b: frames.get('t', Math.min(i + 1, STEP * 5)), mix: f - i };
}

/* ---------- запуск ---------- */


initLists();
showProduct(0);

// переключатель вариантов света — только если их больше одного
if (frames.variants.length > 1) {
  const bar = el('nav', { className: 'variants', ariaLabel: 'Варианты освещения' });
  for (const v of frames.variants) {
    const b = el('button', { type: 'button', textContent: v.key, title: v.label });
    if (v.key === frames.variant) b.setAttribute('aria-current', 'true');
    b.addEventListener('click', () => frames.choose(v.key));
    bar.append(b);
  }
  bar.append(el('span', { textContent: frames.variants.find((v) => v.key === frames.variant).label }));
  document.body.append(bar);
}
initNav();
resize();
readScroll();
app.sp = app.spGoal;

initChat();
initCalc({
  onState(phase) { app.phase = phase; },
  onModel(geometry, name) {
    $('printTitle').textContent = geometry ? 'Так будет печататься ваша деталь' : 'Как идёт печать';
  },
});

// фон: WebGL со стеклом, без него — простой холст и CSS-размытие
const canvas = $('gl');
let glass = null;
try { glass = createGlass(canvas); } catch (err) { console.warn('WebGL недоступен', err); }
let ctx2d = null;
if (!glass) {
  document.documentElement.classList.add('no-gl');
  const c = canvas.cloneNode();
  canvas.replaceWith(c);
  ctx2d = c.getContext('2d');
}

// кадры: сначала ближайшие, потом остальные
if (frames.available) {
  frames.want('t', app.sp * STEP, 2);
  setTimeout(() => { frames.wantAll('t'); frames.wantAll('p'); frames.wantAll('c'); }, 600);
} else {
  $('loading').textContent = 'Кадры ещё не собраны: запустите tools/render/pack.py';
}
frames.onFrame(() => {});

window.addEventListener('resize', () => { resize(); readScroll(); });
window.addEventListener('scroll', () => {
  readScroll();
  frames.wantRange('t', app.sp * STEP, app.spGoal * STEP);
  // подлетаем к слайду принтеров — сразу грузим все кадры карусели, чтобы поворот шёл без пропусков
  if (CAR && !app.carLoaded && Math.abs(app.spGoal - 3) < 1.2) { app.carLoaded = true; frames.wantRange('c', 0, 3 * CAR); }
  frames.want('t', app.spGoal * STEP, 1);
  if (Math.round(app.spGoal) === 2) frames.want('p', 0, 3);
}, { passive: true });
window.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  app.mx = (e.clientX / window.innerWidth) * 2 - 1;
  app.my = (e.clientY / window.innerHeight) * 2 - 1;
}, { passive: true });

let last = performance.now();
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const spWas = app.sp;
  app.sp = damp(app.sp, app.spGoal, calm ? 40 : 5, dt);
  // уходим со слайда принтеров не с главным принтером — сначала карусель возвращается к Voron 2.4
  // (кадры пролёта сняты с ним), камера ждёт на месте
  if (CAR && Math.abs(spWas - 3) < 0.04 && Math.abs(app.spGoal - 3) > 0.02) { // любое движение прокрутки со слайда
    if (app.product !== 0) { const n = PRODUCTS.length; showProduct(app.product <= n / 2 ? -app.product : n - app.product, 1.0); } // кратчайшим путём // назад к главному принтеру — плавно, около секунды на шаг
    if (app.carPos !== app.carGoal) app.sp = spWas;
  }
  if (Math.abs(app.sp - app.spGoal) < 0.0004) app.sp = app.spGoal;
  // кадр ещё не загружен — камера ждёт на последнем загруженном, а не перескакивает на далёкий
  const fNow = app.sp * STEP;
  if (frames.available && frames.has('t', spWas * STEP)
      && !(frames.has('t', Math.floor(fNow)) && frames.has('t', Math.ceil(fNow)))) app.sp = spWas;
  app.px = damp(app.px, calm ? 0 : app.mx, 2.5, dt);
  app.py = damp(app.py, calm ? 0 : app.my, 2.5, dt);

  layoutPanels();
  syncChrome(dt);
  const f = pickFrames(dt);
  if (f.a) $('loading').classList.add('is-done');
  const t = now / 1000;
  const breathe = calm ? 0 : Math.sin(t * 0.25) * 0.006;
  if (glass && f.a) {
    glass.draw({
      ...f,
      imgAspect: frames.aspect,
      panels: glassRects.concat(glassEls),
      // телефон: кадр целиком и выше нижней панели
      shift: W < 820 ? [app.px * 0.008, 0.16]
        : H > W ? [app.px * 0.008 + 0.1 * clamp01(1 - Math.abs(app.sp - 3)), app.py * 0.006]   // вертикальный монитор: на слайде принтеров кадр к принтеру
        : [app.px * 0.008, app.py * 0.006],
      zoom: (W < 820 ? 1.35 : 1.03) + breathe,
      fit: W < H && W < 820 ? 1 : 0,  // телефон — кадр целиком; большой вертикальный экран — заполняет без полос
      // боке катушек на приветствии (справа вверху кадра), плавно гаснет к соседнему слайду
      bokeh: [0.84, 0.26, 0.34, clamp01(1 - Math.abs(app.sp - 5) * 1.6)],
      veil: veils,
      lens: [0.5, 0.58, (app.lens || 0) * 0.32, (app.lens || 0) * 0.22],
      time: t,
    });
  } else if (ctx2d && f.a) {
    const c = ctx2d.canvas;
    c.width = c.clientWidth;
    c.height = c.clientHeight;
    const s = Math.max(c.width / f.a.width, c.height / f.a.height);
    ctx2d.drawImage(f.a, (c.width - f.a.width * s) / 2, (c.height - f.a.height * s) / 2, f.a.width * s, f.a.height * s);
  }
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);
