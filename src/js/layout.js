// Раскладка стеклянных панелей по слайдам. Панели A, B, C живут всё время
// и плавно перетекают из позиции одного слайда в позицию следующего — композиции не повторяются.
// Номер — номер содержимого/кадров (0 — «О нас» … 5 — приветствие); на странице слайды идут 5 → 0.
// Прямоугольники в CSS-пикселях: x, y, w, h, r (радиус).

const M = 16;     // отступ от края экрана
const RAIL = 72;  // ширина навигации слева

// Сетка: рамка (слева — сразу за меню, сверху/справа/снизу — GRID_M от края), внутри 12 колонок и 8 рядов
// с промежутками GAP. Все панели стоят по колонкам и линиям рядов. Клавиша G показывает сетку поверх сайта.
const GRID_M = 44;
const GAP = 16;
export function grid(W, H) {
  let l = M + RAIL + 28;
  const t = GRID_M;
  let r = W - GRID_M;
  // сверхширокий экран: сетка не шире ~1,9 высоты, по центру — панели не растягиваются в ленты
  const extra = (r - l) - H * 1.9;
  if (extra > 0) { l += extra / 2; r -= extra / 2; }
  const b = H - GRID_M;
  const cw = (r - l - GAP * 11) / 12;
  const rh = (b - t - GAP * 7) / 8;
  return { l, t, r, b, cw, rh };
}

function desktop(W, H) {
  const G = grid(W, H);
  const col = (c) => G.l + c * (G.cw + GAP);
  const span = (n) => n * G.cw + (n - 1) * GAP;
  const row = (r) => G.t + r * (G.rh + GAP);
  const rspan = (n) => n * G.rh + (n - 1) * GAP;
  const cell = (c, n, r, m) => ({ x: col(c), y: row(r), w: span(n), h: rspan(m), r: 28 });
  const top = (c, n, h) => ({ x: col(c), y: G.t, w: span(n), h: Math.min(h, G.b - G.t), r: 28 });       // прижата к верхней линии
  const bottom = (c, n, h) => ({ x: col(c), y: G.b - Math.min(h, G.b - G.t), w: span(n), h: Math.min(h, G.b - G.t), r: 28 }); // к нижней
  const full = (c, n) => ({ x: col(c), y: G.t, w: span(n), h: G.b - G.t, r: 30 });
  const bare = (rect) => ({ ...rect, g: 0 });                       // текст без стекла
  const NONE = { x: W / 2, y: H + 40, w: 0, h: 0, r: 0, g: 0 };     // панель спрятана
  const n3 = W < 1200 ? 4 : 3;      // на узких экранах (планшет горизонтально, малый ноутбук) узкие панели — на колонку шире
  const short = H < 760;            // низкий экран
  const all = [
    { // 0 о нас: время работы — слева вверху, о нас и авторы — слева внизу, где найти — справа внизу
      A: bottom(8, 4, 470),
      B: top(0, n3, short || W < 1200 ? 170 : 140),
      C: bottom(0, 4, 240),
    },
    { // 1 расчёт: слева загрузка и настройки, справа чат, посередине виден принтер
      A: full(0, 12),     // одна общая панель: слева расчёт, справа чат с нейросетью
      B: NONE,
      C: NONE,
      D: NONE,
    },
    { // 2 печать: параметры — слева вверху, «ваша деталь» — справа вверху, описание — слева внизу, прогресс — справа внизу
      A: bottom(7, 5, 170),
      B: top(8, 4, 210),
      C: top(0, n3, 196),
      D: bottom(0, n3, short ? 230 : 250),
    },
    { // 3 принтеры (карусель): слева на треть — панель товара, в углах — текст без панелей, принтер правее центра
      A: cell(0, 4, 1, 7),
      B: NONE,                                   // тексты в углах убраны
      C: NONE,
      D: bare(top(0, 4, rspan(1))),
    },
    { // 4 магазин: заголовок без стекла сверху, «что продаём» — слева, принтеры — справа внизу
      A: bare(top(0, 7, rspan(2))),
      B: bottom(0, 4, Math.min(470, rspan(6))),                    // по содержимому, прижата к нижней линии
      C: NONE,
      D: bottom(7, 5, Math.min(370, rspan(6))),                    // по содержимому, без пустоты
    },
    { // 5 приветствие: N17 и описание — от верхней линии, блок с кнопкой — у нижней, «цена за минуту» — справа у нижней
      A: bare({ ...top(0, 4, rspan(5)), y: G.t + 20 }), // на приветствии текст на ~5 мм ниже верхней линии
      B: bottom(0, n3, 236),
      C: bare(bottom(8, 4, rspan(4))),           // «цену посчитает нейросеть» — крупно, на весь правый низ
    },
  ];
  return all.map((sl) => ({ D: NONE, ...sl }));
}

// телефон: навигация снизу, главная панель — нижний лист, остальные спрятаны
function phone(W, H) {
  const bar = 64;
  const sw = Math.min(W - 20, 720);  // на широких вертикальных экранах лист не шире 720 и по центру
  const sx = (W - sw) / 2;
  const sheet = (h) => ({ x: sx, y: H - bar - 20 - h, w: sw, h, r: 24 });
  const none = { x: W / 2, y: H, w: 0, h: 0, r: 0, g: 0 };
  const hs = [340, Math.min(H * 0.8, 720), 240, 380, Math.min(H * 0.6, 470), Math.min(H * 0.56, 470)]; // расчёт — высокая шторка с прокруткой
  return hs.map((h, i) => (i === 5
    // приветствие на телефоне: логотип и текст без стекла сверху, блок с кнопкой — нижний лист
    ? { A: { x: sx + 10, y: 64, w: sw - 20, h: Math.round(H * 0.42), r: 0, g: 0 }, B: sheet(230), C: H > 700 ? { x: sx + 10, y: H - bar - 20 - 230 - 16 - 120, w: sw - 20, h: 120, r: 0, g: 0 } : none, D: none }
    : i === 4
    // магазин на телефоне: заголовок сверху без стекла, мини-каталог — нижний лист
    ? { A: { x: sx + 10, y: 64, w: sw - 20, h: 150, r: 0, g: 0 }, B: sheet(Math.min(H * 0.62, 520)), C: none, D: none }
    : { A: { ...sheet(h), g: i === 5 ? 0 : 1 }, B: none, C: none, D: none }));
}

// телефон и любой вертикальный экран (планшет стоя, монитор 1080×1920) — раскладка с нижним листом
export const isPhone = (W, H) => W < 820 || H > W * 1.2;

export const RAIL_W = RAIL;
export const MARGIN = M;

export function layouts(W, H) {
  const all = isPhone(W, H) ? phone(W, H) : desktop(W, H);
  all.W = W;
  all.H = H;
  return all;
}

const ease = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

// Переход между слайдами: панель сжимается в кружок в своём углу, кружок перелетает в угол
// новой панели и вырастает в неё. Так панели не висят посередине полупрозрачными «призраками».
const DOT = 40;                                   // кружок ≈ 1 см
const mix = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t), r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t) });
function dotOf(r, W, H) {                         // кружок в углу панели, ближнем к краю экрана
  const x = r.x + r.w / 2 < W / 2 ? r.x : r.x + r.w - DOT;
  const y = r.y + r.h / 2 < H / 2 ? r.y : r.y + r.h - DOT;
  return { x, y, w: DOT, h: DOT, r: DOT / 2, g: r.g };
}

export function rectAt(all, key, sp) {
  const i = Math.max(0, Math.min(all.length - 2, Math.floor(sp)));
  const t = Math.max(0, Math.min(1, sp - i));
  let a = { g: 1, ...all[i][key] };
  let b = { g: 1, ...all[i + 1][key] };
  if (t <= 0) return a;
  if (t >= 1) return b;
  const noA = a.w < 1;
  const noB = b.w < 1;
  if (noA && noB) return a;
  let da = noA ? null : dotOf(a, all.W, all.H);
  let db = noB ? null : dotOf(b, all.W, all.H);
  if (noA) { da = { ...db, g: 0 }; a = da; }       // панели не было — кружок появляется в углу новой
  if (noB) { db = { ...da, g: 0 }; b = db; }       // панель уходит — кружок гаснет в своём углу
  if (t < 0.38) return mix(a, da, ease(t / 0.38));
  if (t < 0.62) return mix(da, { ...db, g: noB ? 0 : db.g }, ease((t - 0.38) / 0.24));
  return mix(db, b, ease((t - 0.62) / 0.38));
}
