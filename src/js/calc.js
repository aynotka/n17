// Экран принтера: загрузка файла, «раздумья» ИИ и расчёт стоимости.

import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';
import { ThreeMFLoader } from 'three/addons/loaders/3MFLoader.js';
import { Box3, Vector3 } from 'three';
import { MATERIALS, LAYERS, PRICING, LINKS } from './config.js';
import { estimate as priceOf, DEFAULT_INFILL as INFILL } from './pricing.mjs';

const $ = (id) => document.getElementById(id);
const STL_LIMIT = 60 * 1024 * 1024;
const THINK_MS = 3800;
const THOUGHTS = ['Читаю файл', 'Измеряю объём', 'Подбираю положение на столе', 'Считаю пластик и время'];

const rub = new Intl.NumberFormat('ru-RU');

function meshVolume(geometry) {
  // сумма знаковых объёмов тетраэдров, мм³ (индексированную сетку разворачиваем)
  if (geometry.index) geometry = geometry.toNonIndexed();
  const p = geometry.attributes.position.array;
  let v = 0;
  for (let i = 0; i < p.length; i += 9) {
    v += (p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7])
      - p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6])
      + p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6])) / 6;
  }
  return Math.abs(v);
}

// Разбор файла: объём и габариты измеряем по настоящей сетке (STL, OBJ, 3MF).
// Ничего не выдумываем: для STEP и фото объём неизвестен — его уточняет посетитель (размеры в чате).
const LIMIT_MM = 1000;  // больше метра по любой оси — это не деталь для печати (или файл в других единицах)
async function analyse(file) {
  const isPhoto = file.type.startsWith('image/');
  const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
  if (isPhoto) return { volume: null, size: null, geometry: null, isPhoto: true, exact: false, kind: 'photo' };
  if (file.size > STL_LIMIT) return { error: 'Файл больше 60 МБ — пришлите его в Telegram, посчитаем вручную.' };
  try {
    let geometries = [];
    if (ext === 'stl') {
      geometries = [new STLLoader().parse(await file.arrayBuffer())];
    } else if (ext === 'obj') {
      new OBJLoader().parse(await file.text()).traverse((o) => { if (o.isMesh) geometries.push(o.geometry.clone().applyMatrix4(o.matrixWorld)); });
    } else if (ext === '3mf') {
      const group = new ThreeMFLoader().parse(await file.arrayBuffer());
      group.updateMatrixWorld(true);
      group.traverse((o) => { if (o.isMesh) geometries.push(o.geometry.clone().applyMatrix4(o.matrixWorld)); });
    } else {
      // STEP и прочие форматы CAD в браузере не измерить — размеры уточним в чате
      return { volume: null, size: null, geometry: null, isPhoto: false, exact: false, kind: 'cad' };
    }
    const box = new Box3();
    let volume = 0;
    for (const g of geometries) {
      g.computeBoundingBox();
      box.union(g.boundingBox);
      volume += meshVolume(g) / 1000;
    }
    const v = box.getSize(new Vector3());
    const size = [v.x, v.y, v.z];
    if (!geometries.length || !(volume > 0.01) || !size.every((n) => Number.isFinite(n) && n > 0)) {
      return { error: 'В файле нет замкнутой 3D-модели — проверьте файл или пришлите другой.' };
    }
    if (size.some((n) => n > LIMIT_MM)) {
      return { error: 'Модель больше метра по одной из сторон — возможно, файл в других единицах. Уточните размеры в чате.' };
    }
    return { volume, size, geometry: geometries[0], isPhoto: false, exact: true, kind: 'mesh' };
  } catch (e) {
    console.warn('файл не разобран', e);
    return { error: 'Не получилось прочитать файл — он повреждён или это не 3D-модель.' };
  }
}

// общая формула с сервером (src/js/pricing.mjs)
function estimate(model, material, layer, qty, infill) {
  return priceOf({ MATERIALS, LAYERS, PRICING }, { volume: model.volume, material: material.id, layer: layer.id, infill: infill.id, qty, photo: model.isPhoto });
}

// уменьшенная копия фото для нейросети (JPEG до 1024 px)
function photoPreview(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1024 / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = () => { URL.revokeObjectURL(url); resolve(null); };
    img.src = url;
  });
}

function formatTime(hours) {
  const m = Math.max(10, Math.round((hours * 60) / 5) * 5);
  const h = Math.floor(m / 60);
  if (!h) return `${m} мин`;
  return m % 60 ? `${h} ч ${m % 60} мин` : `${h} ч`;
}

export function initCalc({ onModel, onState }) {
  const root = $('tablet');
  const input = $('fileInput');
  const state = { phase: 'idle', material: 0, layer: 1, infill: 1, qty: 1, model: null, run: 0, last: null };

  $('orderBtn').href = LINKS.order;

  const steppers = {
    material: { get: () => MATERIALS[state.material].name, step: (d) => { state.material = (state.material + d + MATERIALS.length) % MATERIALS.length; } },
    layer: { get: () => LAYERS[state.layer].name, step: (d) => { state.layer = Math.min(LAYERS.length - 1, Math.max(0, state.layer + d)); } },
    infill: { get: () => INFILL[state.infill].name, step: (d) => { state.infill = Math.min(INFILL.length - 1, Math.max(0, state.infill + d)); } },
    qty: { get: () => String(state.qty), step: (d) => { state.qty = Math.min(99, Math.max(1, state.qty + d)); } },
  };

  // подсказка: почему изменилась цена — по последнему тронутому параметру
  function hintFor(kind, r) {
    const m = MATERIALS[state.material];
    const parts = `Пластик ${rub.format(r.parts.material)} ₽ · работа принтера ${rub.format(r.parts.machine)} ₽ · запуск ${rub.format(r.parts.setup)} ₽${r.parts.photo ? ` · моделирование ${rub.format(r.parts.photo)} ₽` : ''}.`;
    const why = {
      material: `${m.name}: ${m.price} ₽ за грамм — ${m.note}. PLA самый доступный, ABS и нейлон дороже, зато прочнее и держат нагрев.`,
      layer: `Слой ${LAYERS[state.layer].name}: ${LAYERS[state.layer].note}. Чем тоньше слой, тем глаже поверхность, но печать дольше и дороже.`,
      infill: `Заполнение ${INFILL[state.infill].name} — ${INFILL[state.infill].note}. Больше заполнение — прочнее, но уходит больше пластика.`,
      qty: state.qty > 1 ? `${state.qty} шт.: ${rub.format(r.perPiece)} ₽ за штуку${r.discount ? `, скидка на время печати ${r.discount}%` : ''} — запуск оплачивается один раз на заказ.` : 'Партия дешевле в пересчёте на штуку: запуск один на заказ, а от 5 штук время печати дешевле.',
    }[kind];
    return kind === 'qty' && why ? `${why} ${parts}` : parts; // пояснения к остальному — над каждой строкой
  }

  // над каждой строкой: что даёт выбор и метки цены/прочности
  const dots = (n, of = 3) => '●'.repeat(n) + '○'.repeat(of - n);
  function renderHints() {
    const m = MATERIALS[state.material];
    const l = LAYERS[state.layer];
    const f = INFILL[state.infill];
    const info = {
      material: [m.hint || m.note, `${'₽'.repeat(m.cost || 1)} · прочность ${dots(m.strength || 1)}`],
      layer: [l.hint || l.note, `${'₽'.repeat(l.cost || 1)} · гладкость ${dots(l.quality || 1)}`],
      infill: [f.hint || f.note, `${'₽'.repeat(f.cost || 1)} · прочность ${dots(f.strength || 1)}`],
      qty: [state.qty > 1 ? 'Партия дешевле в пересчёте на штуку: запуск оплачивается один раз, а от 5 штук печать идёт со скидкой.' : 'Сколько одинаковых деталей напечатать. Чем больше партия, тем дешевле одна деталь.', state.model ? `${rub.format(estimate(state.model, m, l, state.qty, f).perPiece)} ₽ за штуку` : ''],
    };
    for (const [k, [hint, tags]] of Object.entries(info)) {
      const h = root.querySelector(`[data-hint="${k}"]`);
      const t = root.querySelector(`[data-tags="${k}"]`);
      if (h) h.textContent = hint;
      if (t) t.textContent = tags;
    }
  }

  function renderSteppers() {
    root.querySelectorAll('[data-stepper]').forEach((el) => {
      el.querySelector('output').textContent = steppers[el.dataset.stepper].get();
    });
    renderHints();
    root.querySelectorAll('#materialList [data-i]').forEach((el) => {
      el.setAttribute('aria-pressed', String(Number(el.dataset.i) === state.material));
    });
  }

  function renderResult() {
    if (!state.model) return;
    if (!(state.model.volume > 0)) {
      $('price').textContent = '—';
      document.querySelectorAll('[data-price]').forEach((el) => { el.textContent = '—'; });
      $('weight').textContent = '';
      $('time').textContent = '';
      $('size').textContent = '';
      $('calcHint').textContent = state.model.isPhoto
        ? 'По фото объём не измерить — напишите в чате примерные размеры детали, посчитаем с моделированием.'
        : 'Этот формат в браузере не измерить — напишите в чате габариты или пришлите STL, OBJ или 3MF.';
      renderHints();
      return;
    }
    const r = estimate(state.model, MATERIALS[state.material], LAYERS[state.layer], state.qty, INFILL[state.infill]);
    $('calcHint').textContent = hintFor(state.last, r);
    renderHints();
    $('price').textContent = `${rub.format(r.total)} ₽`;
    document.querySelectorAll('[data-price]').forEach((el) => { el.textContent = `${rub.format(r.total)} ₽`; });
    $('weight').textContent = `${rub.format(Math.max(1, Math.round(r.grams)))} г`;
    $('time').textContent = formatTime(r.hours);
    const s = state.model.size;
    $('size').textContent = s ? `${s.map((n) => Math.round(n)).join(' × ')} мм` : (state.model.isPhoto ? 'с моделированием' : '');
  }

  function setPhase(phase) {
    state.phase = phase;
    root.dataset.state = phase;
    $('dial').disabled = phase === 'busy';
    $('dial').setAttribute('aria-label', phase === 'done' ? 'Загрузить другой файл' : 'Загрузить модель или фото');
    onState?.(phase);
  }

  function setView(view) {
    root.dataset.view = view;
    root.querySelectorAll('.rail__btn').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === view)));
  }

  function reset() {
    state.run++;
    state.model = null;
    $('statusText').textContent = 'Готов к расчёту';
    $('statusBar').style.width = '0%';
    $('dialProgress').style.strokeDashoffset = 100;
    setPhase('idle');
  }

  async function handle(file) {
    if (!file || state.phase === 'busy') return;
    const run = ++state.run;
    setView('calc');
    setPhase('busy');
    $('fileName').textContent = file.name.length > 22 ? file.name.slice(0, 12) + '…' + file.name.slice(-8) : file.name;

    const started = performance.now();
    const glyphs = root.querySelectorAll('.glyph');
    const tick = () => {
      if (run !== state.run || state.phase !== 'busy') return;
      const t = Math.min(1, (performance.now() - started) / THINK_MS);
      $('statusText').textContent = THOUGHTS[Math.min(THOUGHTS.length - 1, Math.floor(t * THOUGHTS.length))];
      $('statusBar').style.width = `${t * 100}%`;
      $('dialProgress').style.strokeDashoffset = 100 - t * 100;
      const g = Math.floor((performance.now() - started) / 620) % glyphs.length;
      glyphs.forEach((el, i) => el.classList.toggle('is-on', i === g));
      if (t < 1) requestAnimationFrame(tick);
    };
    tick();

    const [model] = await Promise.all([analyse(file), new Promise((r) => setTimeout(r, THINK_MS))]);
    if (run !== state.run) return;
    if (model.error) {
      reset();
      $('statusText').textContent = model.error;
      return;
    }
    state.model = model;
    $('statusText').textContent = model.exact ? 'Готово, объём измерен' : model.isPhoto ? 'Фото загружено — уточните размеры' : 'Нужны размеры детали';
    $('statusBar').style.width = '100%';
    renderResult();
    setPhase('done');
    onModel?.(model.geometry, file.name);
    // чат на этом же слайде видит модель: объём, габариты, а для фото — уменьшенную картинку
    const image = model.isPhoto ? await photoPreview(file) : null;
    window.dispatchEvent(new CustomEvent('n17:model', { detail: { name: file.name, volume: model.volume, size: model.size, exact: model.exact, isPhoto: model.isPhoto, kind: model.kind, image } }));
  }

  // кнопки
  root.querySelectorAll('[data-stepper] button').forEach((b) => {
    b.addEventListener('click', () => {
      state.last = b.closest('[data-stepper]').dataset.stepper;
      steppers[state.last].step(Number(b.dataset.dir));
      renderSteppers();
      renderResult();
    });
  });
  root.querySelectorAll('.rail__btn').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $('dial').addEventListener('click', () => input.click());
  $('uploadBtn').addEventListener('click', () => input.click());
  $('againBtn').addEventListener('click', () => { reset(); input.click(); });
  input.addEventListener('change', () => { handle(input.files[0]); input.value = ''; });

  // перетаскивание файла на экран
  const live = () => !root.closest('[inert]'); // только пока виден слайд расчёта
  window.addEventListener('dragover', (e) => { if (live()) { e.preventDefault(); root.classList.add('is-drop'); } });
  window.addEventListener('dragleave', () => root.classList.remove('is-drop'));
  window.addEventListener('drop', (e) => {
    root.classList.remove('is-drop');
    if (!live()) return;
    e.preventDefault();
    handle(e.dataTransfer.files[0]);
  });

  // вариант, выбранный в чате, — сразу в ползунки
  window.addEventListener('n17:preset', (e) => {
    const p = e.detail;
    const mi = MATERIALS.findIndex((m) => m.id === p.material);
    const li = LAYERS.findIndex((l) => l.id === String(p.layer));
    const fi = INFILL.findIndex((f) => f.id === Number(p.infill));
    if (mi >= 0) state.material = mi;
    if (li >= 0) state.layer = li;
    if (fi >= 0) state.infill = fi;
    if (p.qty) state.qty = Math.min(99, Math.max(1, p.qty));
    if ((!state.model || !(state.model.volume > 0)) && p.volume) {
      // объём из чата (оценка по размерам) — для фото и форматов, которые не измерить в браузере
      state.model = { ...(state.model || {}), volume: p.volume, size: state.model?.size || null, geometry: null, isPhoto: Boolean(p.photo ?? state.model?.isPhoto), exact: false };
      $('statusText').textContent = 'Оценка из чата';
      $('fileName').textContent = 'по описанию';
      setPhase('done');
    }
    state.last = null;
    renderSteppers();
    renderResult();
  });

  renderSteppers();
  reset();
  return { state };
}
