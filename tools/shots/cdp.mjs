import { writeFileSync } from 'node:fs';
const [name, w, h, slides, dpr = '1', extra = '', wait = '3500'] = process.argv.slice(2);
const t = await (await fetch('http://127.0.0.1:9333/json/new?about:blank', { method: 'PUT' })).json();
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((r) => { ws.onopen = r; });
let id = 0; const P = new Map(); const logs = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && P.has(m.id)) { P.get(m.id)(m); P.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') logs.push('exception: ' + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 500));
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(m.params.type + ': ' + m.params.args.map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 500));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') logs.push('log: ' + m.params.entry.text.slice(0, 300)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; P.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ev = async (expression) => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.result?.value;
for (const d of ['Runtime', 'Log', 'Page', 'Network']) await send(d + '.enable');
await send('Network.setCacheDisabled', { cacheDisabled: true });
await send('Emulation.setDeviceMetricsOverride', { width: +w, height: +h, deviceScaleFactor: +dpr, mobile: +w < 600 });
await send('Page.navigate', { url: (process.env.URL || 'file:///Users/fedornikisin/cloudflare/n17/public/index.html') + (process.env.QS || '') });
await sleep(4500);
await ev(`document.head.append(Object.assign(document.createElement('style'),{textContent:'html{scroll-behavior:auto!important;scroll-snap-type:none!important}'}))`);
for (const s of slides.split(',')) {
  await ev(`(() => { const el = document.querySelectorAll('.slide')[${Math.floor(+s)}]; scrollTo(0, el.offsetTop + ${+s % 1} * el.offsetHeight); })()`); await sleep(+wait);
  if (extra) console.log('js →', JSON.stringify(await ev(extra)));
  const r = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${name}-${s}.png`, Buffer.from(r.result.data, 'base64'));
}
console.log(logs.length ? [...new Set(logs)].join('\n') : 'консоль чистая');
await fetch(`http://127.0.0.1:9333/json/close/${t.id}`); ws.close();
