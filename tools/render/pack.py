"""Упаковывает кадры из Blender для сайта.

PNG → WebP → JS-порции public/frames/<вариант>/<размер>/<серия>-NN.js.
Кадры лежат внутри скриптов как data-URI: так сайт открывается с диска двойным кликом и WebGL
может читать кадры (обычные картинки с file:// браузеры в WebGL не пускают).

Серии: t — пролёты камеры между слайдами, p — печать N17, c — карусель принтеров (поворот стола), s — старая витрина.
Список вариантов — public/frames/manifest.js (на сайте их можно переключать).

Запуск: python3 tools/render/pack.py <папка кадров> <имя варианта> [подпись] [--preview]
  --preview — черновик: один размер 960×600 (и для компьютера, и для телефона)
"""
import base64
import glob
import io
import json
import os
import re
import shutil
import sys

from PIL import Image

args = [a for a in sys.argv[1:] if not a.startswith('--')]
SRC, NAME = args[0], args[1]
LABEL = args[2] if len(args) > 2 else NAME
PREVIEW = '--preview' in sys.argv
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
FRAMES = os.path.join(ROOT, 'public', 'frames')
OUT = os.path.join(FRAMES, NAME)
SIZES = {'sd': (960, 600, 70)} if PREVIEW else {'hd': (1600, 1000, 72), 'sd': (960, 600, 66)}
CHUNK = 8
PRINT_SECONDS = 9  # ролик печати (подъезд, печать, парковка) идёт столько секунд при любом числе кадров

series = {}
for path in sorted(glob.glob(os.path.join(SRC, '*.png'))):
    m = re.match(r'^([tpsc])(\d{3})\.png$', os.path.basename(path))
    if m:
        series.setdefault(m.group(1), []).append(path)
if 't' not in series:
    sys.exit('нет кадров пролёта t000.png…')

shutil.rmtree(OUT, ignore_errors=True)
entry = {
    'label': LABEL,
    'chunk': CHUNK,
    'sizes': {k: [w, h] for k, (w, h, _) in SIZES.items()},
    'seq': {k: len(v) for k, v in series.items()},
    'step': (len(series['t']) - 1) // 5,  # кадров между соседними слайдами
    'printFps': len(series.get('p', [])) / PRINT_SECONDS,
}
total = {k: 0 for k in SIZES}
for name, files in series.items():
    for size, (w, h, q) in SIZES.items():
        os.makedirs(os.path.join(OUT, size), exist_ok=True)
        for c in range(0, len(files), CHUNK):
            uris = []
            for f in files[c:c + CHUNK]:
                im = Image.open(f).convert('RGB').resize((w, h), Image.LANCZOS)
                buf = io.BytesIO()
                im.save(buf, 'WEBP', quality=q, method=5)
                uris.append('data:image/webp;base64,' + base64.b64encode(buf.getvalue()).decode())
            js = f'N17F({json.dumps(name)},{c},{json.dumps(uris)});\n'
            with open(os.path.join(OUT, size, f'{name}-{c // CHUNK:02d}.js'), 'w') as fh:
                fh.write(js)
            total[size] += len(js)

# общий список вариантов: дописываем или обновляем этот
manifest_path = os.path.join(FRAMES, 'manifest.js')
variants = {}
if os.path.exists(manifest_path):
    m = re.search(r'window\.N17_VARIANTS = (\{.*\});', open(manifest_path).read(), re.S)
    if m:
        variants = json.loads(m.group(1))
variants[NAME] = entry
variants = {k: variants[k] for k in sorted(variants) if os.path.isdir(os.path.join(FRAMES, k))}
with open(manifest_path, 'w') as fh:
    fh.write('// Сгенерировано tools/render/pack.py\nwindow.N17_VARIANTS = ' + json.dumps(variants, ensure_ascii=False) + ';\n')
print(NAME, 'серии:', entry['seq'], 'шаг:', entry['step'], '; объём:', {k: f'{v / 1e6:.1f} МБ' for k, v in total.items()})
