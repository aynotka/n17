// Фон из кадров Blender + жидкое стекло панелей (WebGL).
// Стекло матовое, в духе Apple: гладкое размытие (кадр хранится с мип-уровнями — уменьшенными копиями,
// стекло берёт фон из размытой копии, поэтому сквозь панель нет пикселей и двоения), лёгкое преломление
// у кромок, белый блик по верхнему краю и мягкая тень. Боке — та же размытая копия в заданной области кадра.
// Работает в любом браузере с WebGL — CSS-искажение «как у Apple» в Firefox не поддерживается.

const MAX = 12;

const VERT = `
attribute vec2 aPos;
void main() { gl_Position = vec4(aPos, 0.0, 1.0); }`;

const FRAG = `
precision highp float;
uniform sampler2D uA;
uniform sampler2D uB;
uniform float uMix;
uniform vec2 uRes;          // размер холста в пикселях
uniform float uImg;         // соотношение сторон кадра
uniform vec2 uShift;        // параллакс (доли экрана)
uniform float uZoom;
uniform float uDpr;
uniform vec4 uRect[${MAX}]; // x, y, w, h в пикселях холста (начало — верхний левый угол)
uniform float uRad[${MAX}];
uniform float uAlpha[${MAX}];
uniform int uCount;
uniform float uTime;
uniform float uFit;         // 0 — заполнить экран, 1 — вписать целиком (телефон: фон и так чёрный)
uniform vec4 uVeil[4];      // растушёванное размытие под текстом без стекла: x, y, w, h (пиксели холста)
uniform float uVeilA[4];
uniform int uVeilN;
uniform vec4 uBokeh;
uniform vec4 uLens;         // наезд с искажением: центр (доли кадра), сила наезда, бочкообразное искажение        // боке: центр (x, y в долях кадра), радиус (в высотах кадра), сила 0…1

// координата кадра «cover»: заполняет экран без полос, лишнее обрезается
vec2 frameUV(vec2 p) {
  vec2 uv = p / uRes;
  float sa = uRes.x / uRes.y;
  vec2 cover = sa > uImg ? vec2(1.0, uImg / sa) : vec2(sa / uImg, 1.0);
  vec2 contain = sa > uImg ? vec2(sa / uImg, 1.0) : vec2(1.0, uImg / sa);
  uv = (uv - 0.5) * mix(cover, contain, uFit) / uZoom + 0.5 + uShift;
  if (uLens.z > 0.0001) {           // наезд к точке uLens.xy и лёгкая «бочка», как у широкого объектива
    vec2 d = uv - uLens.xy;
    float r2 = dot(d * vec2(uImg, 1.0), d * vec2(uImg, 1.0));
    uv = uLens.xy + d / (1.0 + uLens.z) * (1.0 - uLens.w * r2);
  }
  return uv;
}

// кадр; lod — насколько размыть (уровень уменьшенной копии)
vec3 smp(vec2 uv, float lod) {
  float inside = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  uv = clamp(uv, 0.001, 0.999);
  return mix(texture2D(uA, uv, lod).rgb, texture2D(uB, uv, lod).rgb, uMix) * inside;
}

// гладкое размытие: 5 выборок из уменьшенной копии — без ступенек
vec3 soft(vec2 uv, float lod) {
  vec2 o = exp2(lod) / vec2(2048.0, 1024.0) * 0.8;
  return (smp(uv, lod) * 2.0 + smp(uv + vec2(o.x, o.y), lod) + smp(uv - vec2(o.x, o.y), lod)
        + smp(uv + vec2(o.x, -o.y), lod) + smp(uv + vec2(-o.x, o.y), lod)) / 6.0;
}

vec3 bg(vec2 p) {
  vec2 uv = frameUV(p);
  vec3 c = smp(uv, 0.0);
  if (uBokeh.w > 0.001) {
    float d = length((uv - uBokeh.xy) * vec2(uImg, 1.0));
    float m = (1.0 - smoothstep(uBokeh.z * 0.55, uBokeh.z, d)) * uBokeh.w;
    if (m > 0.001) c = mix(c, soft(uv, 3.2), m);
  }
  return c;
}

float sdBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

vec3 frosted(vec2 p) {
  return soft(frameUV(p), 4.3);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec3 col = bg(p);

  // растушёванное размытие под текстом: края растворяются, рамки нет
  for (int i = 0; i < 4; i++) {
    if (i >= uVeilN) break;
    vec4 v = uVeil[i];
    float d = sdBox(p - (v.xy + v.zw * 0.5), v.zw * 0.5, 0.0);
    float m = (1.0 - smoothstep(-20.0 * uDpr, 80.0 * uDpr, d)) * uVeilA[i];
    if (m > 0.001) col = mix(col, soft(frameUV(p), 4.0) * 0.5, m * 0.85);
  }

  // ближайшая панель
  float best = 1e9;
  vec4 R = vec4(0.0);
  float rad = 0.0;
  float alpha = 0.0;
  float shadow = 0.0;
  for (int i = 0; i < ${MAX}; i++) {
    if (i >= uCount) break;
    vec4 r = uRect[i];
    vec2 c = r.xy + r.zw * 0.5;
    float d = sdBox(p - c, r.zw * 0.5, uRad[i]);
    float ds = sdBox(p - c - vec2(0.0, 14.0 * uDpr), r.zw * 0.5, uRad[i]);
    shadow = max(shadow, uAlpha[i] * 0.45 * exp(-max(ds, 0.0) / (26.0 * uDpr)));
    // внутри нескольких стёкол — рисуем верхнее (последнее в списке), например кнопку на панели
    if (d < 0.0 || (best >= 0.0 && d < best)) { best = d; R = r; rad = uRad[i]; alpha = uAlpha[i]; }
  }
  col *= 1.0 - shadow * step(0.0, best);

  if (best < 0.0 && alpha > 0.001) {
    vec2 c = R.xy + R.zw * 0.5;
    float e = -best;                       // расстояние до кромки внутрь
    vec2 n = normalize(vec2(
      sdBox(p + vec2(1.0, 0.0) - c, R.zw * 0.5, rad) - sdBox(p - vec2(1.0, 0.0) - c, R.zw * 0.5, rad),
      sdBox(p + vec2(0.0, 1.0) - c, R.zw * 0.5, rad) - sdBox(p - vec2(0.0, 1.0) - c, R.zw * 0.5, rad)) + 1e-5);
    float rim = 26.0 * uDpr;
    float k = pow(1.0 - clamp(e / rim, 0.0, 1.0), 2.2);
    vec2 disp = n * k * 14.0 * uDpr;       // лёгкая линза у кромки
    vec3 glass = frosted(p + disp);
    // матовое стекло: фон проступает мягким пятном, сверху — светлая дымчатая заливка
    glass = mix(glass, vec3(0.16, 0.165, 0.18), 0.55) + vec3(0.02);
    float sheen = 0.045 * (1.0 - (p.y - R.y) / R.w);
    glass += sheen;
    float light = max(0.0, dot(-n, normalize(vec2(0.55, 0.85))));
    glass += k * light * 0.22;                                  // блик по верхней кромке
    glass += (1.0 - smoothstep(0.0, 1.4 * uDpr, e)) * 0.16;      // тонкая светлая грань
    col = mix(col, glass, alpha * smoothstep(0.0, 1.0 * uDpr, e));
  }

  // виньетка
  vec2 v = p / uRes - 0.5;
  col *= 1.0 - dot(v, v) * 0.55;
  gl_FragColor = vec4(col, 1.0);
}`;

export function createGlass(canvas) {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: false });
  if (!gl) return null;
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, 'aPos');
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const U = {};
  for (const n of ['uA', 'uB', 'uMix', 'uRes', 'uImg', 'uShift', 'uZoom', 'uDpr', 'uRect', 'uRad', 'uAlpha', 'uCount', 'uTime', 'uFit', 'uBokeh', 'uVeil', 'uVeilA', 'uVeilN', 'uLens']) U[n] = gl.getUniformLocation(prog, n);

  const tex = [0, 1].map((unit) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0]));
    gl.generateMipmap(gl.TEXTURE_2D);
    return { t, unit, img: null };
  });
  gl.uniform1i(U.uA, 0);
  gl.uniform1i(U.uB, 1);

  // мип-уровни в WebGL1 есть только у текстур со стороной 2^n — растягиваем кадр на холст 2048×1024
  const pot = document.createElement('canvas');
  pot.width = 2048;
  pot.height = 1024;
  const pctx = pot.getContext('2d');
  function upload(slot, img) {
    if (!img || slot.img === img) return;
    pctx.drawImage(img, 0, 0, pot.width, pot.height);
    gl.activeTexture(gl.TEXTURE0 + slot.unit);
    gl.bindTexture(gl.TEXTURE_2D, slot.t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, pot);
    gl.generateMipmap(gl.TEXTURE_2D);
    slot.img = img;
  }

  let dpr = 1;
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
  }

  const rects = new Float32Array(MAX * 4);
  const rads = new Float32Array(MAX);
  const alphas = new Float32Array(MAX);
  const veils = new Float32Array(16);
  const veilA = new Float32Array(4);

  return {
    // a, b — соседние кадры, mix — доля второго; panels — [{x,y,w,h,r,a}] в CSS-пикселях
    draw({ a, b, mix = 0, imgAspect = 1.6, panels = [], shift = [0, 0], zoom = 1, time = 0, fit = 0, bokeh = [0, 0, 0, 0], veil = [], lens = [0.5, 0.5, 0, 0] }) {
      resize();
      upload(tex[0], a);
      upload(tex[1], b || a);
      const n = Math.min(MAX, panels.length);
      for (let i = 0; i < n; i++) {
        const p = panels[i];
        rects.set([p.x * dpr, p.y * dpr, p.w * dpr, p.h * dpr], i * 4);
        rads[i] = Math.min(p.r * dpr, (p.h * dpr) / 2, (p.w * dpr) / 2);
        alphas[i] = p.a ?? 1;
      }
      gl.uniform1f(U.uMix, mix);
      gl.uniform2f(U.uRes, canvas.width, canvas.height);
      gl.uniform1f(U.uImg, imgAspect);
      gl.uniform2f(U.uShift, shift[0], shift[1]);
      gl.uniform1f(U.uZoom, zoom);
      gl.uniform1f(U.uDpr, dpr);
      gl.uniform4fv(U.uRect, rects);
      gl.uniform1fv(U.uRad, rads);
      gl.uniform1fv(U.uAlpha, alphas);
      gl.uniform1i(U.uCount, n);
      gl.uniform1f(U.uTime, time);
      gl.uniform1f(U.uFit, fit);
      gl.uniform4f(U.uBokeh, bokeh[0], bokeh[1], bokeh[2], bokeh[3]);
      gl.uniform4f(U.uLens, lens[0], lens[1], lens[2], lens[3]);
      const nv = Math.min(4, veil.length);
      for (let i = 0; i < nv; i++) {
        const v = veil[i];
        veils.set([v.x * dpr, v.y * dpr, v.w * dpr, v.h * dpr], i * 4);
        veilA[i] = v.a;
      }
      gl.uniform4fv(U.uVeil, veils);
      gl.uniform1fv(U.uVeilA, veilA);
      gl.uniform1i(U.uVeilN, nv);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
