// Запись демо-видео сайта: CDP screencast из headless Brave → кадры → WebM (MediaRecorder в отдельной вкладке).
// Запуск: браузер с --remote-debugging-port=9333, сайт на localhost:8080. node record.mjs out.webm
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const OUT = process.argv[2] || 'demo.webm';
const W = 1280, H = 720;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function target() {
  const t = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
  let id = 0; const P = new Map(); const handlers = [];
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); } if (m.method) handlers.forEach((h) => h(m)); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result?.exceptionDetails) console.log('JS:', r.result.exceptionDetails.exception?.description?.slice(0, 200)); return r.result?.result?.value; };
  return { t, ws, send, ev, on: (h) => handlers.push(h) };
}

// ---------- запись ----------
const A = await target();
for (const d of ['Runtime', 'Page', 'DOM']) await A.send(d + '.enable');
await A.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
const frames = [];
A.on((m) => {
  if (m.method === 'Page.screencastFrame') {
    frames.push({ data: m.params.data, ts: m.params.metadata.timestamp });
    A.send('Page.screencastFrameAck', { sessionId: m.params.sessionId });
  }
});
await A.send('Page.navigate', { url: 'http://localhost:8080/' });
await sleep(6000);
// подписи поверх сайта (только для видео)
await A.ev(`(() => { const c = document.createElement('div'); c.id = 'demoCap';
  c.style.cssText = 'position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:99999;padding:12px 22px;border-radius:14px;background:rgba(10,10,12,.82);color:#fff;font:500 19px/1.35 Onest,system-ui,sans-serif;max-width:900px;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.5);transition:opacity .35s;opacity:0;pointer-events:none';
  document.body.append(c); window.cap = (t) => { c.style.opacity = t ? 1 : 0; if (t) c.textContent = t; }; })()`);
const cap = (t) => A.ev(`cap(${JSON.stringify(t)})`);
const go = (hash) => A.ev(`document.querySelector('.rail__nav a[href="${hash}"]').click()`);
const typeText = async (sel, text) => { await A.ev(`document.querySelector('${sel}').focus()`); for (const ch of text) { await A.send('Input.insertText', { text: ch }); await sleep(45); } };
const upload = async (file) => {
  const doc = await A.send('DOM.getDocument', {});
  const q = await A.send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
  await A.send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [resolve(file)] });
};
const waitReply = async (n, max = 60000) => { const t0 = Date.now(); while (Date.now() - t0 < max) { const k = await A.ev(`document.querySelectorAll('.chat__msg--bot:not(.is-wait)').length`); if (k >= n) return; await sleep(400); } };

await A.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: W, maxHeight: H, everyNthFrame: 1 });
await sleep(500);
await cap('N17 — сайт студии 3D-печати с ИИ-ассистентом для расчёта стоимости'); await sleep(4000);
await cap('Фон — 3D-сцена принтера, меняется при прокрутке'); await go('#filament'); await sleep(3500);
await go('#shop'); await sleep(3500);
await cap('Процесс печати'); await go('#print'); await sleep(4000);
await cap('Расчёт: калькулятор и ИИ-ассистент на одном экране'); await go('#calc'); await sleep(3500);
await cap('Загружаем модель STL — объём и габариты измеряются прямо в браузере'); await upload('кронштейн.stl'); await sleep(5000);
await cap('Спрашиваем ассистента своими словами');
await typeText('#chatInput', 'Нужен кронштейн для полки на балконе. Какой пластик выбрать?'); await sleep(500);
await A.ev(`document.getElementById('chatForm').requestSubmit()`);
await cap('ИИ-агент уточняет задачу и вызывает инструмент расчёта — цены считает точная формула, а не модель');
await waitReply(2); await sleep(5000);
await A.ev(`document.getElementById('chatLog').scrollTop = 1e6`); await sleep(2500);
const hasOpt = await A.ev(`document.querySelectorAll('.chat__opt').length`);
if (hasOpt) {
  await cap('Выбор варианта в чате сразу выставляет настройки калькулятора — цены совпадают');
  await A.ev(`(document.querySelectorAll('.chat__opt')[1] || document.querySelector('.chat__opt')).click()`); await sleep(5000);
}
await cap('Проверка изображений: присылаем скриншот вместо фото детали');
await upload('скриншот-калькулятора.png'); await sleep(3500);
await A.ev(`document.getElementById('chatInput').value = ''`);
await typeText('#chatInput', 'Вот фото, сколько будет стоить печать?'); await sleep(400);
await A.ev(`document.getElementById('chatForm').requestSubmit()`);
await waitReply(3); await sleep(1000);
await cap('Агент-проверяющий распознал скриншот: цену по нему не считает и просит фото детали или файл');
await A.ev(`document.getElementById('chatLog').scrollTop = 1e6`); await sleep(6500);
await cap('n17.teambleb.org'); await sleep(3000);
await A.send('Page.stopScreencast');
console.log('кадров:', frames.length, 'длительность:', (frames.at(-1).ts - frames[0].ts).toFixed(1), 'с');
await A.ev(`(async () => { const ps = [...document.querySelectorAll('.chat__msg--bot p')].map(p => p.textContent); return ps.slice(-2); })()`).then((x) => console.log('ответы:', JSON.stringify(x).slice(0, 700)));

// ---------- кадры на диск (MP4 собирает mp4.swift) ----------
import('node:fs').then(({ mkdirSync, writeFileSync: wf, rmSync }) => {
  rmSync('frames', { recursive: true, force: true }); mkdirSync('frames');
  const list = frames.map((f, i) => { const n = `frames/${String(i).padStart(5, '0')}.jpg`; wf(n, Buffer.from(f.data, 'base64')); return `${n} ${f.ts - frames[0].ts}`; });
  wf('frames.txt', list.join('\n') + '\n');
  console.log('кадры сохранены:', list.length);
});
await sleep(3000);
await fetch(`http://127.0.0.1:9333/json/close/${A.t.id}`); A.ws.close();
