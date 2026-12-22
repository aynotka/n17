// Чат-ассистент на слайде расчёта (нейросеть — на нашем сервере, см. server/index.mjs).
// Сайт шлёт историю и данные загруженной модели на /api/chat; сервер отвечает текстом и подсказками для экрана:
// три варианта печати (карточки), конкретная цена, кнопка в Telegram.
// Переписка хранится в браузере (localStorage) 7 дней — после обновления страницы чат продолжается.
import { AI, LINKS } from './config.js';

const KEY = 'n17-chat';
const TTL = 7 * 24 * 3600 * 1000;
const rub = new Intl.NumberFormat('ru-RU');

const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter(Boolean));
  return n;
};

// адрес сервера: из config.js, а на сайте с сервером — /api/chat на том же адресе
const endpoint = () => AI?.endpoint || (location.protocol.startsWith('http') ? '/api/chat' : '');

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && Date.now() - s.at < TTL) return s;
  } catch { /* приватный режим — начнём заново */ }
  return { at: Date.now(), messages: [], model: null };
}
function save(state) {
  try {
    state.at = Date.now();
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch { /* нет места или приватный режим — переживём */ }
}

export function initChat() {
  const log = document.getElementById('chatLog');
  const form = document.getElementById('chatForm');
  const input = document.getElementById('chatInput');
  if (!log || !form) return;
  let state = load();
  let pendingImage = null;   // фото уходит нейросети один раз — с ближайшим сообщением
  let busy = false;

  const scroll = () => { log.scrollTop = log.scrollHeight; };

  function optionsCard(o) {
    return el('div', { className: 'chat__options' }, ...o.items.map((it) => {
      const b = el('button', { type: 'button', className: 'chat__opt' },
        el('b', { textContent: it.name }),
        el('strong', { textContent: `${rub.format(it.total)} ₽` }),
        el('span', { textContent: `${it.material} · слой ${it.layer} · ${it.infill}%` }),
        el('em', { textContent: it.why }));
      b.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('n17:preset', { detail: { material: it.materialId, layer: it.layerId, infill: it.infill, qty: o.qty, volume: o.volume, photo: o.photo } }));
        log.querySelectorAll('.chat__opt').forEach((x) => x.classList.toggle('is-on', x === b));
      });
      return b;
    }));
  }

  function telegramCard(t) {
    const user = (LINKS.telegram || '').replace(/^https?:\/\/t\.me\//, '').replace(/\/.*$/, '');
    const href = user ? `https://t.me/${user}?text=${encodeURIComponent(`Здравствуйте! Хочу заказать печать: ${t.summary}`)}` : LINKS.telegram;
    return el('div', { className: 'chat__tg' },
      el('p', { textContent: t.summary }),
      el('a', { className: 'buy buy--glass buy--red', href, target: '_blank', rel: 'noopener', textContent: 'Обсудить заказ в Telegram' }));
  }

  // **жирный** из ответа нейросети — в <b>, остальное как текст (без innerHTML)
  function rich(text) {
    const p = el('p');
    String(text || '').split(/(\*\*[^*\n]+\*\*)/g).forEach((part) => {
      if (/^\*\*[^*\n]+\*\*$/.test(part)) p.append(el('b', { textContent: part.slice(2, -2) }));
      else if (part) p.append(document.createTextNode(part.replace(/^\s*[-*]\s+/gm, '• ')));
    });
    return p;
  }

  function bubble(m) {
    const node = el('div', { className: `chat__msg chat__msg--${m.role === 'user' ? 'me' : 'bot'}` }, m.role === 'user' ? el('p', { textContent: m.text }) : rich(m.text));
    log.append(node);
    if (m.ui?.options) log.append(optionsCard(m.ui.options));
    if (m.ui?.price) {
      const p = m.ui.price;
      log.append(el('div', { className: 'chat__price' }, el('strong', { textContent: `${rub.format(p.total)} ₽` }), el('span', { textContent: `${p.material} · слой ${p.layer} · ${p.infill}% · ${p.qty} шт.` })));
    }
    if (m.ui?.telegram) log.append(telegramCard(m.ui.telegram));
    return node;
  }

  function renderAll() {
    log.replaceChildren();
    bubble({ role: 'assistant', text: 'Расскажите, какую деталь нужно напечатать и для чего, или загрузите модель слева — подскажу материал и посчитаю цену.' });
    for (const m of state.messages) bubble(m);
    scroll();
  }

  window.addEventListener('n17:model', (e) => {
    const { image, ...info } = e.detail;
    state.model = info;
    pendingImage = image || null;
    save(state);
    if (!busy && !state.messages.length) {
      input.value = info.isPhoto ? 'Загрузил фото детали — сколько будет стоить печать?' : 'Загрузил модель — какой вариант печати посоветуете?';
      input.focus();
    }
  });

  document.getElementById('chatReset')?.addEventListener('click', () => {
    state = { at: Date.now(), messages: [], model: null };
    pendingImage = null;
    save(state);
    renderAll();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || busy) return;
    input.value = '';
    state.messages.push({ role: 'user', text });
    save(state);
    bubble({ role: 'user', text });
    scroll();

    const url = endpoint();
    if (!url) {
      bubble({ role: 'assistant', text: 'Чат с нейросетью работает, когда сайт открыт с сервера. Пока можно написать нам в Telegram.', ui: { telegram: { summary: text.slice(0, 200) } } });
      scroll();
      return;
    }
    busy = true;
    const wait = el('div', { className: 'chat__msg chat__msg--bot is-wait' }, el('p', { textContent: 'Считаю…' }));
    log.append(wait);
    scroll();
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: state.messages.map(({ role, text: t }) => ({ role, text: t })), model: state.model, image: pendingImage }),
      });
      const data = await res.json().catch(() => ({}));
      wait.remove();
      if (!res.ok) throw new Error(data.error || `Ошибка ${res.status}`);
      pendingImage = null;
      const m = { role: 'assistant', text: data.reply, ui: data.ui || {} };
      state.messages.push(m);
      save(state);
      bubble(m);
    } catch (err) {
      wait.remove();
      bubble({ role: 'assistant', text: `${err.message || 'Не получилось связаться с нейросетью.'} Можно написать нам в Telegram.` });
    }
    busy = false;
    scroll();
  });

  renderAll();
}
