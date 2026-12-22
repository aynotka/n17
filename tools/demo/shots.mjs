import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const P = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
const shot = async (n) => { const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 85 }); writeFileSync(`../../public/presentation/img/${n}.jpg`, Buffer.from(r.result.data, 'base64')); };
for (const d of ['Runtime', 'Page', 'DOM']) await send(d + '.enable');
const view = (w, h) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 600 });
await view(1600, 900);
await send('Page.navigate', { url: 'http://localhost:8080/' }); await sleep(6000);
const chat = { at: Date.now(), model: null, messages: [
  { role: 'user', text: 'Нужен кронштейн для полки на балконе. Какой пластик выбрать?' },
  { role: 'assistant', text: 'Для балкона лучше «Прочный» на ABS: держит нагрузку и перепады температуры, около 590 ₽. Если нагрузка небольшая — «Оптимальный» на PETG, около 530 ₽. PLA на солнце размягчается, для улицы не советую.' },
  { role: 'user', text: 'Вот фото, сколько будет стоить печать?' },
  { role: 'assistant', text: 'Похоже, вы прислали скриншот калькулятора, а не фото детали, поэтому по нему стоимость не посчитаю. Пришлите фото самого кронштейна рядом с линейкой или файл модели STL, OBJ, 3MF.' } ] };
await ev(`localStorage.setItem('n17-chat', ${JSON.stringify(JSON.stringify(chat))})`);
await send('Page.navigate', { url: 'http://localhost:8080/#hello' }); await sleep(6000);
await shot('hello');
const go = async (h, ms = 3500) => { await ev(`document.querySelector('.rail__nav a[href="${h}"]').click()`); await sleep(ms); };
await go('#filament'); await shot('shop');
await go('#shop'); await shot('printers');
await go('#print', 4500); await shot('print');
await go('#calc');
const doc = await send('DOM.getDocument', {}); const q = await send('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: '#fileInput' });
await send('DOM.setFileInputFiles', { nodeId: q.result.nodeId, files: [resolve('кронштейн.stl')] }); await sleep(5000);
await shot('calc');
await view(390, 844); await sleep(2500); await go('#hello', 3000); await shot('phone');
await fetch(`http://127.0.0.1:9333/json/close/${t.id}`); ws.close();
console.log('ok');
