import { writeFileSync } from 'node:fs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const P = new Map();
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://localhost:8080/presentation/' }); await sleep(3500);
const r = await send('Page.printToPDF', { printBackground: true, preferCSSPageSize: true });
writeFileSync('../../public/presentation/N17-presentation.pdf', Buffer.from(r.result.data, 'base64'));
for (const i of [0, 2, 4, 5, 6, 8]) {
  await send('Runtime.evaluate', { expression: `scrollTo(0, document.querySelectorAll('.s')[${i}].offsetTop)` }); await sleep(400);
  const s = await send('Page.captureScreenshot', { format: 'jpeg', quality: 70 }); writeFileSync(`p${i}.jpg`, Buffer.from(s.result.data, 'base64'));
}
await fetch(`http://127.0.0.1:9333/json/close/${t.id}`); ws.close(); console.log('ok');
