"""Сцена для Blender: полный Voron 2.4 (Enderon, GPL-3.0) в невесомости, синий неоновый свет.

Читает дамп STEP (tools/step-dump-ocp.py), строит материалы, группы движения, печать N17,
камеру и рендерит кадры для сайта.
Запуск: Blender -b -P tools/render/scene.py -- <дамп Voron> <папка кадров> [режим: test|all] [кадры через запятую]
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Vector, Euler, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
DUMP, OUT = argv[0], argv[1]
MODE = argv[2] if len(argv) > 2 else 'test'
ONLY = [int(x) for x in argv[3].split(',') if x.strip()] if len(argv) > 3 and argv[3] and MODE not in ('products', 'catalog') else None
os.makedirs(OUT, exist_ok=True)

MM = 0.001

# ---------- чистая сцена ----------
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
world = bpy.data.worlds.new('void')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0, 0, 0, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0
scene.world = world

# ---------- материалы ----------
def principled(name, color, metal=0.0, rough=0.5, emission=None, estr=0.0, transmission=0.0, ior=1.45, bump=0.0, bump_scale=600.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    b.inputs['IOR'].default_value = ior
    b.inputs['Transmission Weight'].default_value = transmission
    if emission:
        b.inputs['Emission Color'].default_value = (*emission, 1)
        b.inputs['Emission Strength'].default_value = estr
    if bump:
        tc = nt.nodes.new('ShaderNodeTexCoord')
        noise = nt.nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = bump_scale
        noise.inputs['Detail'].default_value = 4
        bm = nt.nodes.new('ShaderNodeBump')
        bm.inputs['Strength'].default_value = bump
        bm.inputs['Distance'].default_value = 0.0004
        nt.links.new(tc.outputs['Object'], noise.inputs['Vector'])
        nt.links.new(noise.outputs['Fac'], bm.inputs['Height'])
        nt.links.new(bm.outputs['Normal'], b.inputs['Normal'])
    return m

MATS = {
    'red': principled('ABS красный', (0.42, 0.012, 0.012), rough=0.42, bump=0.25),
    'black': principled('Анодированный алюминий', (0.012, 0.012, 0.014), metal=0.75, rough=0.3, bump=0.08, bump_scale=900),
    'plastic': principled('Чёрный пластик', (0.008, 0.008, 0.009), rough=0.45, bump=0.2),
    'steel': principled('Сталь', (0.62, 0.63, 0.65), metal=1.0, rough=0.2, bump=0.06, bump_scale=2000),
    'alu': principled('Алюминий', (0.8, 0.81, 0.83), metal=1.0, rough=0.24, bump=0.12, bump_scale=1400),
    'brass': principled('Латунь', (0.8, 0.55, 0.25), metal=1.0, rough=0.25),
    'glass': principled('Стекло панелей', (0.75, 0.8, 0.85), rough=0.03, transmission=1.0, ior=1.49),  # в EEVEE — полупрозрачное, см. ниже
    'screen': principled('Экран', (0.01, 0.015, 0.03), rough=0.08, emission=(0.18, 0.42, 1.0), estr=1.2),
    'led': principled('Светодиоды', (1, 1, 1), emission=(0.55, 0.75, 1.0), estr=6.0),
}


def classify(color):
    if not color:
        return 'steel'
    r, g, b = color
    mx, mn = max(color), min(color)
    l = (mx + mn) / 2
    s = 0 if mx == mn else (mx - mn) / (1 - abs(2 * l - 1) + 1e-6)
    if s > 0.45 and r > g * 2 and r > 0.25:
        return 'red'
    if s > 0.45 and r > b * 2 and g > b * 1.3:
        return 'brass'
    if l < 0.12:
        return 'black' if l > 0.03 else 'plastic'
    if s > 0.1 and s < 0.35 and l < 0.55:
        return 'black'
    if l > 0.85:
        return 'alu'
    return 'steel'


# ---------- геометрия ----------
meta = json.load(open(os.path.join(DUMP, 'meshes.json')))['meshes']
blob = np.fromfile(os.path.join(DUMP, 'meshes.bin'), dtype=np.uint8)


def group_of(path):
    if '/X Axis:1/X Carriage:1' in path:
        return 'carriage'
    if '/Gantry:1/X Axis:1' in path:
        return 'xaxis'
    if '/Gantry:1' in path:
        return 'gantry'
    if '/Front Door Left:1' in path:
        return 'doorL'
    if '/Front Door Right:1' in path:
        return 'doorR'
    return 'frame'


buckets = {}
FAN_PARTS = []
seen = set()
dups = 0
for m in meta:
    p = np.frombuffer(blob, np.float32, m['pos'][1], m['pos'][0]).reshape(-1, 3).astype(np.float64) * MM
    # в сборке есть детали, записанные дважды в одном месте (натяжители в узлах оси Z и портала):
    # их поверхности совпадают и мерцают — оставляем одну копию
    key = (m['idx'][1], tuple(np.round(p.min(0) / MM, 1)), tuple(np.round(p.max(0) / MM, 1)))
    if key in seen:
        dups += 1
        continue
    seen.add(key)
    t = np.frombuffer(blob, np.uint32, m['idx'][1], m['idx'][0]).reshape(-1, 3)
    path = m['path']
    if '4010 Axial Fan' in path:              # вентилятор головы — отдельно, чтобы крутить ротор при печати
        FAN_PARTS.append((p, t, classify(m['color'])))
        continue
    size = p.max(0) - p.min(0)
    srt = np.sort(size)
    kind = classify(m['color'])
    if ('Panel' in path or 'Door' in path) and not any(k in path for k in ('clip', 'Hinge', 'Handle', 'Magnet', 'Latch')) and srt[0] < 0.01 and srt[1] > 0.11:
        kind = 'glass'
    if '/ASM Display:1' in path:
        kind = 'screen' if kind != 'alu' else 'led'
    if '/LEDs' in path and kind == 'alu':
        kind = 'led'
    key = (group_of(path), kind)
    buckets.setdefault(key, []).append((p, t))

# центр принтера → в начало координат
allp = np.concatenate([p for parts in buckets.values() for p, _ in parts])
lo, hi = allp.min(0), allp.max(0)
CENTER = (lo + hi) / 2
print('габарит м', (hi - lo).round(3), 'центр', CENTER.round(3), 'убрано дубликатов', dups, flush=True)

root = bpy.data.objects.new('Принтер', None)
scene.collection.objects.link(root)
G = {}
for name in ('frame', 'gantry', 'xaxis', 'carriage'):
    e = bpy.data.objects.new(name, None)
    scene.collection.objects.link(e)
    G[name] = e
G['frame'].parent = root
G['gantry'].parent = root
G['xaxis'].parent = G['gantry']
G['carriage'].parent = G['xaxis']


def make(name, parts, mat, parent):
    verts, faces, off = [], [], 0
    for p, t in parts:
        verts.append(p - CENTER)
        faces.append(t + off)
        off += len(p)
    v = np.concatenate(verts)
    f = np.concatenate(faces)
    me = bpy.data.meshes.new(name)
    me.from_pydata(v.tolist(), [], f.tolist())
    me.validate(clean_customdata=False)
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(32))
    ob = bpy.data.objects.new(name, me)
    ob.data.materials.append(mat)
    if mat is MATS['glass']:
        ob.visible_shadow = False  # иначе в EEVEE стекло не пускает свет внутрь камеры
    scene.collection.objects.link(ob)
    ob.parent = parent
    return ob


doors = {}
for (group, kind), parts in buckets.items():
    if group in ('doorL', 'doorR'):
        doors.setdefault(group, []).append((kind, parts))
        continue
    make(f'{group}-{kind}', parts, MATS[kind], G[group])

# дверцы: шарнир у бокового края
for side, items in doors.items():
    pts = np.concatenate([p for _, parts in items for p, _ in parts]) - CENTER
    hx = pts[:, 0].min() if side == 'doorL' else pts[:, 0].max()
    hy = pts[:, 1].min()
    pivot = bpy.data.objects.new(side, None)
    scene.collection.objects.link(pivot)
    pivot.parent = root
    pivot.location = (hx, hy, 0)
    for kind, parts in items:
        ob = make(f'{side}-{kind}', [(p, t) for p, t in parts], MATS[kind], pivot)
        ob.location = (-hx, -hy, 0)
    G[side] = pivot

# вентилятор головы: делим деталь на несвязанные куски; ротор — куски у центра и меньше рамки
FAN = None
if FAN_PARTS:
    allf = np.concatenate([pp for pp, _, _ in FAN_PARTS])
    fc = (allf.min(0) + allf.max(0)) / 2
    fsize = allf.max(0) - allf.min(0)
    ax = int(np.argmin(fsize))                       # ось вентилятора — самый тонкий размер
    plane = [i for i in range(3) if i != ax]
    rotor, stator = [], []
    for pp, tt, kind in FAN_PARTS:
        par = np.arange(len(pp))                     # связные куски: объединяем вершины по треугольникам
        def find(i):
            while par[i] != i:
                par[i] = par[par[i]]
                i = par[i]
            return i
        for a, b, c in tt:
            ra, rb, rc = find(a), find(b), find(c)
            par[rb] = ra
            par[find(rc)] = ra
        roots = np.array([find(i) for i in range(len(pp))])
        for r in np.unique(roots):
            vmask = roots == r
            fmask = vmask[tt[:, 0]]
            sub_t = tt[fmask]
            idx = np.nonzero(vmask)[0]
            remap = -np.ones(len(pp), dtype=np.int64)
            remap[idx] = np.arange(len(idx))
            sp = pp[idx]
            st = remap[sub_t]
            ext = (sp.max(0) - sp.min(0))[plane].max()
            cen = (sp.max(0) + sp.min(0)) / 2
            near = np.linalg.norm((cen - fc)[plane]) < 0.004
            (rotor if near and ext < 0.85 * fsize[plane].max() else stator).append((sp, st, kind))
    for kind in {k for _, _, k in stator}:
        make(f'fan-stator-{kind}', [(sp, st) for sp, st, k in stator if k == kind], MATS[kind], G['carriage'])
    if rotor:
        FAN = bpy.data.objects.new('Ротор вентилятора', None)
        scene.collection.objects.link(FAN)
        FAN.parent = G['carriage']
        FAN.location = tuple(fc - CENTER)
        for kind in {k for _, _, k in rotor}:
            ob = make(f'fan-rotor-{kind}', [(sp, st) for sp, st, k in rotor if k == kind], MATS[kind], FAN)
            ob.location = tuple(-(fc - CENTER))
        FAN['axis'] = ax
    print('вентилятор: ротор', len(rotor), 'кусков, рамка', len(stator), flush=True)

def spin_fan(angle_deg):
    if FAN is not None:
        r = [0.0, 0.0, 0.0]
        r[FAN['axis']] = math.radians(angle_deg)
        FAN.rotation_euler = r

print('геометрия готова', flush=True)

# ---------- свет: неоновая точка в пустоте ----------
orb_mat = principled('Неоновый шар', (0, 0, 0), emission=(0.05, 0.3, 1.0), estr=7)
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.012, location=(-0.3, -0.36, 0.2))
orb = bpy.context.object
orb.name = 'Неоновая точка'
orb.data.materials.append(orb_mat)
orb.visible_shadow = False

def light(name, kind, loc, color, power, size=0.0):
    ld = bpy.data.lights.new(name, kind)
    ld.color = color
    ld.energy = power
    if kind == 'POINT':
        ld.shadow_soft_size = size
    if kind == 'AREA':
        ld.size = size
    ob = bpy.data.objects.new(name, ld)
    ob.location = loc
    scene.collection.objects.link(ob)
    return ob

blue = light('Неон', 'POINT', orb.location, (0.12, 0.38, 1.0), 900, 0.012)
rim = light('Контровой', 'AREA', (0.55, 0.7, 0.55), (0.75, 0.85, 1.0), 120, 0.6)
rim.rotation_euler = (Vector((0, 0, 0)) - rim.location).to_track_quat('-Z', 'Y').to_euler()
fill = light('Заполняющий', 'AREA', (0.9, -1.0, -0.1), (1.0, 0.95, 0.9), 26, 1.2)
fill.rotation_euler = (Vector((0, 0, 0.05)) - fill.location).to_track_quat('-Z', 'Y').to_euler()

# ---------- варианты освещения ----------
LIGHT = int(os.environ.get('N17_LIGHT', '0'))

def area(name, loc, color, power, size, aim=(0, 0, 0)):
    ob = light(name, 'AREA', loc, color, power, size)
    ob.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    return ob

def ambient(color, strength):
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (*color, 1)
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = strength

if LIGHT == 1:   # «Неон ярче»: тот же синий неон, сильнее заливка и контур
    blue.data.energy = 1600
    fill.data.energy = 90
    rim.data.energy = 260
    ambient((0.02, 0.04, 0.1), 0.15)
elif LIGHT == 2:  # «Студия Apple»: большой мягкий свет сверху, белые полосы по бокам, синий — лишь акцент
    blue.data.energy = 350
    fill.data.energy = 0
    rim.data.energy = 0
    area('Сверху', (0.0, -0.2, 1.4), (1, 1, 1), 900, 1.6)
    area('Полоса слева', (-1.2, -0.4, 0.2), (0.95, 0.97, 1), 260, 0.35)
    area('Полоса справа', (1.2, 0.2, 0.25), (0.95, 0.97, 1), 260, 0.35)
    ambient((0.05, 0.05, 0.055), 0.25)
elif LIGHT == 3:  # «Тепло и холод»: тёплый свет спереди-слева, холодный синий контур сзади
    blue.data.energy = 900
    fill.data.energy = 0
    rim.data.color = (0.3, 0.5, 1.0)
    rim.data.energy = 420
    area('Тёплый', (-1.1, -1.0, 0.5), (1.0, 0.72, 0.45), 380, 1.0)
    ambient((0.04, 0.03, 0.03), 0.12)
elif LIGHT == 4:  # «Два неона»: синий слева, пурпурный справа, яркие контуры
    blue.data.energy = 1500
    rim.data.energy = 0
    fill.data.energy = 35
    pink = light('Неон пурпурный', 'POINT', (0.45, 0.35, 0.25), (0.9, 0.2, 1.0), 1300, 0.012)
    pm = principled('Пурпурный шар', (0, 0, 0), emission=(0.9, 0.2, 1.0), estr=7)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.012, location=pink.location)
    bpy.context.object.data.materials.append(pm)
    bpy.context.object.visible_shadow = False
    ambient((0.03, 0.02, 0.06), 0.12)
elif LIGHT == 7:  # «Нейтральный»: только большие мягкие источники, без неона и резких бликов
    blue.data.energy = 0
    orb.hide_render = True
    rim.data.energy = 0
    fill.data.energy = 0
    area('Ключ', (-0.9, -1.1, 0.9), (1.0, 0.98, 0.95), 320, 2.4)
    area('Заполняющий мягкий', (1.2, -0.7, 0.2), (0.95, 0.97, 1.0), 120, 2.4)
    area('Контур', (0.6, 1.2, 0.9), (0.95, 0.97, 1.0), 160, 1.8)
    # блики стекла, экрана и ручки — тише
    MATS['screen'].node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 0.35
    MATS['led'].node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 1.2
    gbsdf = MATS['glass'].node_tree.nodes['Principled BSDF']
    gbsdf.inputs['Coat Weight'].default_value = 0.35
    gbsdf.inputs['Specular IOR Level'].default_value = 0.4
elif LIGHT == 6:  # «Как Resend»: без неона, мягкий холодно-белый свет сверху, низкий контраст
    blue.data.energy = 0
    orb.hide_render = True
    fill.data.energy = 30
    rim.data.color = (0.9, 0.93, 1.0)
    rim.data.energy = 180
    area('Сверху мягкий', (0.4, 0.3, 1.3), (0.95, 0.96, 1.0), 260, 1.2)
elif LIGHT == 5:  # «Светлая пустота»: серый градиентный фон и много мягкого света — как предметная съёмка
    blue.data.energy = 600
    fill.data.energy = 140
    rim.data.energy = 300
    area('Сверху', (0.0, 0.0, 1.5), (1, 1, 1), 700, 2.0)
    ambient((0.16, 0.17, 0.19), 0.6)

# ---------- камера ----------
cam_data = bpy.data.cameras.new('Камера')
cam_data.lens = 50
cam = bpy.data.objects.new('Камера', cam_data)
scene.collection.objects.link(cam)
scene.camera = cam
target = bpy.data.objects.new('Цель', None)
scene.collection.objects.link(target)
track = cam.constraints.new('TRACK_TO')
track.target = target
track.track_axis = 'TRACK_NEGATIVE_Z'
track.up_axis = 'UP_Y'

# невесомость: принтер чуть повёрнут к камере
root.rotation_euler = Euler((math.radians(4), math.radians(-3), math.radians(22)))
bpy.context.view_layer.update()
R = root.matrix_world.copy()

# ---------- фон (N17_BG=1…4): виден только камере, на освещение не влияет ----------
BG = int(os.environ.get('N17_BG', '0'))

def camera_background(center, edge, focus, spread):
    """Фон по направлению взгляда: цвет center в сторону focus, к краям — edge"""
    nt = world.node_tree
    out = nt.nodes['World Output']
    light_bg = nt.nodes['Background']
    tc = nt.nodes.new('TexCoordinate') if False else nt.nodes.new('ShaderNodeTexCoord')
    dot = nt.nodes.new('ShaderNodeVectorMath')
    dot.operation = 'DOT_PRODUCT'
    dot.inputs[1].default_value = Vector(focus).normalized()
    nt.links.new(tc.outputs['Generated'], dot.inputs[0])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.interpolation = 'EASE'
    ramp.color_ramp.elements[0].position = 1 - spread
    ramp.color_ramp.elements[0].color = (*edge, 1)
    ramp.color_ramp.elements[1].position = 1.0
    ramp.color_ramp.elements[1].color = (*center, 1)
    nt.links.new(dot.outputs['Value'], ramp.inputs['Fac'])
    cam_bg = nt.nodes.new('ShaderNodeBackground')
    nt.links.new(ramp.outputs['Color'], cam_bg.inputs['Color'])
    cam_bg.inputs['Strength'].default_value = 1.0
    lp = nt.nodes.new('ShaderNodeLightPath')
    mix = nt.nodes.new('ShaderNodeMixShader')
    nt.links.new(lp.outputs['Is Camera Ray'], mix.inputs[0])
    nt.links.new(light_bg.outputs['Background'], mix.inputs[1])
    nt.links.new(cam_bg.outputs['Background'], mix.inputs[2])
    nt.links.new(mix.outputs['Shader'], out.inputs['Surface'])

BEHIND = -(R @ Vector((0.71, -1.87, 0.28))).normalized()  # за принтером, если смотреть с главной

def camera_gradient(near, far, focus, lo, hi):
    """Фон только для камеры: цвет near в сторону focus, far — в противоположную; lo…hi — где идёт переход"""
    nt = world.node_tree
    tc = nt.nodes.new('ShaderNodeTexCoord')
    dot = nt.nodes.new('ShaderNodeVectorMath')
    dot.operation = 'DOT_PRODUCT'
    dot.inputs[1].default_value = Vector(focus).normalized()
    nt.links.new(tc.outputs['Generated'], dot.inputs[0])
    mr = nt.nodes.new('ShaderNodeMapRange')
    mr.inputs['From Min'].default_value = lo
    mr.inputs['From Max'].default_value = hi
    mr.interpolation_type = 'SMOOTHSTEP'
    nt.links.new(dot.outputs['Value'], mr.inputs['Value'])
    mix = nt.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    mix.inputs['A'].default_value = (*far, 1)
    mix.inputs['B'].default_value = (*near, 1)
    nt.links.new(mr.outputs['Result'], mix.inputs['Factor'])
    cam_bg = nt.nodes.new('ShaderNodeBackground')
    nt.links.new(mix.outputs['Result'], cam_bg.inputs['Color'])
    lp = nt.nodes.new('ShaderNodeLightPath')
    sh = nt.nodes.new('ShaderNodeMixShader')
    nt.links.new(lp.outputs['Is Camera Ray'], sh.inputs[0])
    nt.links.new(nt.nodes['Background'].outputs['Background'], sh.inputs[1])
    nt.links.new(cam_bg.outputs['Background'], sh.inputs[2])
    nt.links.new(sh.outputs['Shader'], nt.nodes['World Output'].inputs['Surface'])
if BG == 1:    # чёрный + мягкое пятно света за принтером
    camera_background((0.05, 0.06, 0.09), (0.0, 0.0, 0.0), BEHIND, 0.12)
elif BG == 2:  # градиент как у Apple: светлее за принтером, к краям чёрный
    camera_background((0.16, 0.16, 0.17), (0.004, 0.004, 0.005), BEHIND, 0.45)
elif BG == 3:  # тёмно-синий в тон неону
    camera_background((0.02, 0.05, 0.14), (0.004, 0.008, 0.03), BEHIND, 0.6)
elif BG == 6:  # ровный графит
    camera_gradient((0.032, 0.032, 0.034), (0.032, 0.032, 0.034), (0, 0, 1), -1, 1)
elif BG == 7:  # градиент сверху вниз: светлее над принтером
    camera_gradient((0.11, 0.11, 0.115), (0.008, 0.008, 0.009), (0, 0, 1), -0.25, 0.45)
elif BG == 8:  # мягкий круг света за принтером, как у Apple
    camera_gradient((0.14, 0.14, 0.145), (0.012, 0.012, 0.013), BEHIND, 0.7, 1.0)
elif BG == 9:  # тёплый нейтральный: графит → тёмный беж
    camera_gradient((0.13, 0.115, 0.1), (0.014, 0.012, 0.011), (0, 0, 1), -0.3, 0.5)
elif BG == 10:  # холодный графит: светлее сзади-сверху
    camera_gradient((0.085, 0.095, 0.115), (0.008, 0.009, 0.012), (BEHIND + Vector((0, 0, 0.8))).normalized(), 0.2, 0.95)
elif BG == 5:  # как у Resend: графитовая тьма, дымный луч справа сверху, тонкая полоса света внизу
    camera_background((0.022, 0.022, 0.024), (0.002, 0.002, 0.0025), BEHIND, 0.7)
    # дымка в воздухе — в ней виден луч
    nt = world.node_tree
    vol = nt.nodes.new('ShaderNodeVolumePrincipled')
    vol.inputs['Density'].default_value = 0.0045
    vol.inputs['Anisotropy'].default_value = 0.55
    nt.links.new(vol.outputs['Volume'], nt.nodes['World Output'].inputs['Volume'])
    cam_dir = (R @ Vector((0.71, -1.87, 0.28))).normalized()
    right = cam_dir.cross(Vector((0, 0, 1))).normalized()
    beam = light('Луч', 'SPOT', tuple(Vector((0, 0, 0)) - right * 1.1 + Vector((0, 0, 2.2)) - cam_dir * 0.6), (0.95, 0.96, 1.0), 900, 0.15)
    beam.data.spot_size = math.radians(26)
    beam.data.spot_blend = 0.9
    beam.data.volume_factor = 40.0
    # в дымке светится только луч: остальные лампы её не подсвечивают
    for ob in scene.objects:
        if ob.type == 'LIGHT' and ob is not beam:
            ob.data.volume_factor = 0.0
    ee = scene.eevee
    ee.volumetric_tile_size = '2'
    ee.volumetric_samples = 96
    ee.volumetric_sample_distribution = 0.9
    ee.volumetric_end = 8.0
    ee.use_volumetric_shadows = True
    beam.rotation_euler = (Vector((0, 0, -0.1)) - beam.location).to_track_quat('-Z', 'Y').to_euler()
    # тонкая полоса света внизу — далеко за принтером, видна только камере
    bpy.ops.mesh.primitive_plane_add(size=1)
    streak = bpy.context.object
    streak.scale = (9.0, 0.5, 1)
    sm = principled('Полоса', (0, 0, 0), emission=(0.55, 0.52, 0.46), estr=0.09)
    st = sm.node_tree
    grad = st.nodes.new('ShaderNodeTexGradient')
    grad.gradient_type = 'QUADRATIC_SPHERE'
    tcg = st.nodes.new('ShaderNodeTexCoord')
    mp = st.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value = (0.2, 2.4, 1.0)
    st.links.new(tcg.outputs['Object'], mp.inputs['Vector'])
    st.links.new(mp.outputs['Vector'], grad.inputs['Vector'])
    dim = st.nodes.new('ShaderNodeMath')
    dim.operation = 'MULTIPLY'
    dim.inputs[1].default_value = 0.22  # едва заметная полоса, как у Resend
    st.links.new(grad.outputs['Fac'], dim.inputs[0])
    st.links.new(dim.outputs[0], st.nodes['Principled BSDF'].inputs['Emission Strength'])
    sm.surface_render_method = 'BLENDED'
    st.nodes['Principled BSDF'].inputs['Alpha'].default_value = 1.0
    st.nodes['Principled BSDF'].inputs['Specular IOR Level'].default_value = 0.0  # только свечение, без бликов от ламп
    st.nodes['Principled BSDF'].inputs['Roughness'].default_value = 1.0
    streak.data.materials.append(sm)
    streak.location = tuple(-cam_dir * 3.0 + Vector((0, 0, -0.55)))
    streak.rotation_euler = (math.radians(80), math.radians(-12), math.atan2(cam_dir.y, cam_dir.x) + math.pi / 2)
    streak.visible_diffuse = streak.visible_glossy = streak.visible_shadow = False
elif BG == 4:  # серая студия с полом: принтер стоит, а не парит
    root.rotation_euler = Euler((0, 0, math.radians(22)))
    bpy.context.view_layer.update()
    R = root.matrix_world.copy()
    floor_z = (R @ Vector((0, 0, lo[2] - CENTER[2]))).z
    bpy.ops.mesh.primitive_plane_add(size=12, location=(0, 0, floor_z))
    floor = bpy.context.object
    floor.data.materials.append(principled('Пол студии', (0.09, 0.09, 0.1), rough=0.32))
    camera_background((0.1, 0.1, 0.11), (0.03, 0.03, 0.035), BEHIND, 0.5)


# светодиодная планка под крышей, как у настоящего Voron
led_bar = light('Подсветка камеры', 'AREA', (0, 0, 0.21), (0.85, 0.92, 1.0), 6, 0.3)
led_bar.parent = root
led_bar.rotation_euler = (0, 0, 0)


# ---------- настроение (N17_MOOD=1…5): принтер проступает из тени и дымки ----------
MOOD = int(os.environ.get('N17_MOOD', '0'))

def fog_world(density, color=(0.5, 0.52, 0.55), anis=0.45):
    nt = world.node_tree
    vol = nt.nodes.new('ShaderNodeVolumePrincipled')
    vol.inputs['Density'].default_value = density
    vol.inputs['Color'].default_value = (*color, 1)
    vol.inputs['Anisotropy'].default_value = anis
    nt.links.new(vol.outputs['Volume'], nt.nodes['World Output'].inputs['Volume'])

def fog_floor(density, top, color=(0.45, 0.46, 0.48)):
    """Туман у пола: густой внизу, тает к высоте top (в координатах принтера)"""
    base = (R @ Vector((0, 0, lo[2] - CENTER[2] - 0.15))).z
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, (base + top) / 2))
    box = bpy.context.object
    box.name = 'Туман'
    box.scale = (9, 9, top - base)
    m = bpy.data.materials.new('Туман у пола')
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.remove(nt.nodes['Principled BSDF'])
    vol = nt.nodes.new('ShaderNodeVolumePrincipled')
    vol.inputs['Color'].default_value = (*color, 1)
    vol.inputs['Anisotropy'].default_value = 0.3
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Generated'], sep.inputs['Vector'])
    mr = nt.nodes.new('ShaderNodeMapRange')       # низ коробки — 1, верх — 0
    mr.inputs['From Min'].default_value = 0.0
    mr.inputs['From Max'].default_value = 1.0
    mr.inputs['To Min'].default_value = density
    mr.inputs['To Max'].default_value = 0.0
    mr.interpolation_type = 'SMOOTHSTEP'
    nt.links.new(sep.outputs['Z'], mr.inputs['Value'])
    noise = nt.nodes.new('ShaderNodeTexNoise')   # клочья, чтобы туман не был ровным
    noise.inputs['Scale'].default_value = 3.0
    noise.inputs['Detail'].default_value = 3.0
    nt.links.new(tc.outputs['Object'], noise.inputs['Vector'])
    mul = nt.nodes.new('ShaderNodeMath')
    mul.operation = 'MULTIPLY'
    nt.links.new(mr.outputs['Result'], mul.inputs[0])
    nt.links.new(noise.outputs['Fac'], mul.inputs[1])
    nt.links.new(mul.outputs[0], vol.inputs['Density'])
    nt.links.new(vol.outputs['Volume'], nt.nodes['Material Output'].inputs['Volume'])
    box.data.materials.append(m)

def quiet_lights():
    blue.data.energy = 0
    orb.hide_render = True
    rim.data.energy = 0
    fill.data.energy = 0

def haze_light(factor=0.35):
    # лампы подсвечивают дымку слабо — она остаётся тёмной, принтер проступает из неё
    for ob in scene.objects:
        if ob.type == 'LIGHT':
            ob.data.volume_factor = factor

def volumetrics():
    ee = scene.eevee
    ee.volumetric_tile_size = '2'
    ee.volumetric_samples = 64
    ee.volumetric_end = 7.0
    # без теней в дымке: иначе рама режет луч из-за принтера и в камере встаёт яркий столб
    ee.use_volumetric_shadows = os.environ.get('N17_VOLSHADOW', '0') == '1'

if MOOD:
    quiet_lights()
    camera_gradient((0.01, 0.01, 0.011), (0.002, 0.002, 0.0022), (0, 0, 1), -0.3, 0.6)
    behind_up = R @ Vector((0.35, 1.2, 1.0))
if MOOD == 1:    # из тени: свет только сзади сверху, принтер выступает контуром
    area('Контур сзади', tuple(behind_up), (0.95, 0.97, 1.0), 420, 0.9)
    area('Еле-еле сверху', tuple(R @ Vector((0, -0.4, 1.3))), (1, 1, 1), 45, 1.4)
elif MOOD == 2:  # лёгкая дымка, мягкий свет сверху
    volumetrics()
    fog_world(0.012)
    area('Сверху', tuple(R @ Vector((0.1, -0.3, 1.4))), (1, 0.98, 0.95), 360, 1.4)
    area('Контур', tuple(behind_up), (0.9, 0.94, 1.0), 220, 1.0)
    haze_light(0.5)
elif MOOD == 3:  # туман у пола: принтер выходит из тумана
    volumetrics()
    fog_floor(1.4, (R @ Vector((0, 0, -0.02))).z)
    area('Слева', tuple(R @ Vector((-1.2, -0.6, 0.5))), (1, 0.97, 0.93), 300, 1.6)
    area('Контур', tuple(behind_up), (0.9, 0.94, 1.0), 260, 1.0)
    haze_light(0.3)
elif MOOD == 4:  # дымка и свет из-за принтера: ореол, тёмный силуэт
    volumetrics()
    fog_world(0.015)
    back = light('Из-за принтера', 'SPOT', tuple(R @ Vector((0.1, 1.6, 0.35))), (1.0, 0.96, 0.9), 1400, 0.25)
    back.data.spot_size = math.radians(70)
    back.data.spot_blend = 1.0
    back.rotation_euler = (Vector((0, 0, 0)) - back.location).to_track_quat('-Z', 'Y').to_euler()
    area('Чуть спереди', tuple(R @ Vector((0.5, -1.2, 0.4))), (1, 1, 1), 35, 1.5)
    haze_light(0.0)
    back.data.volume_factor = 1.2  # ореол даёт только свет из-за принтера
elif MOOD == 5:  # холодный туман у пола
    volumetrics()
    fog_floor(1.4, (R @ Vector((0, 0, 0.02))).z, color=(0.32, 0.4, 0.55))
    area('Холодный сбоку', tuple(R @ Vector((-1.2, -0.6, 0.5))), (0.75, 0.85, 1.0), 320, 1.6)
    area('Контур', tuple(behind_up), (0.8, 0.88, 1.0), 300, 1.0)
    haze_light(0.3)

# ---------- печать N17 по настоящей траектории ----------
# точки в локальных координатах принтера (центр в начале, перед смотрит в −Y), метры
BED_TOP = 72 * MM - CENTER[2]
BED_C = Vector((179.5 * MM - CENTER[0], 209.5 * MM - CENTER[1]))
NOZZLE = Vector((205.0 * MM - CENTER[0], 139.1 * MM - CENTER[1], 85.02 * MM - CENTER[2]))  # кончик сопла Revo по CAD
TEXT_W, TEXT_H, TEXT_D = 0.15, 0.045, 0.016

FONT = 'C:/Windows/Fonts/ariblk.ttf' if sys.platform == 'win32' else '/System/Library/Fonts/Supplemental/Arial Black.ttf'
font = bpy.data.fonts.load(FONT)
cu = bpy.data.curves.new('N17-контур', 'FONT')
cu.body = 'N17'
cu.font = font
cu.align_x = 'CENTER'
cu.resolution_u = 6
flat = bpy.data.objects.new('N17-контур', cu)
scene.collection.objects.link(flat)
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
fm = flat.evaluated_get(dg).to_mesh()
P2 = np.array([(v.co.x, v.co.y) for v in fm.vertices])
# контур букв: рёбра, у которых одна грань
from collections import Counter
cnt = Counter()
for poly in fm.polygons:
    vs = list(poly.vertices)
    for i in range(len(vs)):
        e = tuple(sorted((vs[i], vs[(i + 1) % len(vs)])))
        cnt[e] += 1
EDGES = [e for e, c in cnt.items() if c == 1]
xmin, ymin = P2.min(0)
xmax, ymax = P2.max(0)
k = TEXT_W / (xmax - xmin)
k = min(k, TEXT_H / (ymax - ymin))
P2 = (P2 - [(xmin + xmax) / 2, ymin]) * k  # ширина по X, высота букв по Y контура → по Z принтера
LET_H = (ymax - ymin) * k
flat.evaluated_get(dg).to_mesh_clear()

# объёмные буквы: стоят на столе, смотрят вперёд
cu3 = cu.copy()
cu3.extrude = TEXT_D / 2 / k
txt = bpy.data.objects.new('N17', cu3)
scene.collection.objects.link(txt)
txt.parent = root
txt.scale = (k, k, k)
txt.rotation_euler = (math.radians(90), 0, 0)
txt.location = (BED_C.x - (xmin + xmax) / 2 * k, BED_C.y, BED_TOP - ymin * k)
bpy.data.objects.remove(flat)

# буквы режем по высоте слоя настоящей геометрией (булева операция с коробкой) — деталь сплошная
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
txt_mesh = bpy.data.meshes.new_from_object(txt.evaluated_get(dg))
mat_world = txt.matrix_world.copy()
loc_parent = root.matrix_world.inverted() @ mat_world
bpy.data.objects.remove(txt)
txt = bpy.data.objects.new('N17', txt_mesh)
scene.collection.objects.link(txt)
txt.parent = root
txt.matrix_parent_inverse.identity()
txt.matrix_basis = loc_parent
txt_mesh.materials.clear()

print_mat = principled('Пластик печати', (0.86, 0.86, 0.84), rough=0.42)
nt = print_mat.node_tree
wave = nt.nodes.new('ShaderNodeTexWave')
wave.wave_type = 'BANDS'
wave.bands_direction = 'Z'
wave.inputs['Scale'].default_value = 1800
tc = nt.nodes.new('ShaderNodeTexCoord')
nt.links.new(tc.outputs['Generated'], wave.inputs['Vector'])
bump = nt.nodes.new('ShaderNodeBump')
bump.inputs['Strength'].default_value = 0.15
nt.links.new(wave.outputs['Fac'], bump.inputs['Height'])
nt.links.new(bump.outputs['Normal'], nt.nodes['Principled BSDF'].inputs['Normal'])
txt_mesh.materials.append(print_mat)

bpy.ops.mesh.primitive_cube_add(size=1)
cutter = bpy.context.object
cutter.name = 'Срез печати'
cutter.parent = root
cutter.display_type = 'WIRE'
cutter.hide_render = True
mod = txt.modifiers.new('Слои', 'BOOLEAN')
mod.operation = 'INTERSECT'
mod.solver = 'EXACT'
mod.object = cutter

hot_mat = principled('Сопло', (0, 0, 0), emission=(1.0, 0.45, 0.12), estr=0)
bpy.ops.mesh.primitive_uv_sphere_add(radius=0.0025, location=(0, 0, 0))
hot = bpy.context.object
hot.name = 'Горячее сопло'
hot.data.materials.append(hot_mat)
hot.parent = G['carriage']
hot.location = NOZZLE
hot.visible_shadow = False

# сечение букв на высоте h: отрезки по X, внутри которых пластик
def intervals(h):
    xs = []
    for a, b in EDGES:
        (x1, y1), (x2, y2) = P2[a], P2[b]
        if (y1 <= h < y2) or (y2 <= h < y1):
            xs.append(x1 + (h - y1) * (x2 - x1) / (y2 - y1))
    xs.sort()
    return [(xs[i], xs[i + 1]) for i in range(0, len(xs) - 1, 2)]

def layer_path(h):
    """Обход слоя: периметр каждого участка сечения (как стенки в слайсере)."""
    pts = []
    y0, y1 = -TEXT_D / 2, TEXT_D / 2
    for x0, x1 in intervals(h):
        for x, y in ((x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)):
            pts.append(Vector((x, y)))
    return pts

def along(pts, t):
    if len(pts) < 2:
        return pts[0] if pts else Vector((0, 0))
    seg = [(pts[i + 1] - pts[i]).length for i in range(len(pts) - 1)]
    total = sum(seg) or 1
    d = t * total
    for i, L in enumerate(seg):
        if d <= L or i == len(seg) - 1:
            return pts[i].lerp(pts[i + 1], min(1, d / (L or 1)))
        d -= L

TEXT_ORIGIN = Vector((BED_C.x, BED_C.y, BED_TOP))  # низ букв, центр по X

def head_to(p_local):
    G['carriage'].location.x = p_local.x - NOZZLE.x
    G['xaxis'].location.y = p_local.y - NOZZLE.y
    G['gantry'].location.z = p_local.z - NOZZLE.z

def set_cut(z_local):
    # коробка-срез: от стола до текущей высоты слоя
    bottom = BED_TOP - 0.005
    h = max(0.0002, z_local - bottom)
    cutter.location = (TEXT_ORIGIN.x, TEXT_ORIGIN.y, bottom + h / 2)
    cutter.scale = (TEXT_W * 1.4, TEXT_D * 3, h)
    txt.hide_render = bool(z_local <= BED_TOP + 0.0003)

# ---------- катушки в невесомости (слайд «Обучение») ----------
SPOOL_COLORS = [(0.86, 0.85, 0.82), (0.1, 0.25, 0.85), (0.4, 0.75, 0.55), (0.85, 0.22, 0.16)]
spool_root = bpy.data.objects.new('Катушки', None)
scene.collection.objects.link(spool_root)
spool_root.parent = root
spools = []

# катушка по размерам настоящей (Bambu Lab): Ø200 × 67 мм, фланцы с тремя окнами и рёбрами, ступица Ø55
flange_mat = principled('Катушка: пластик', (0.012, 0.012, 0.014), rough=0.32, bump=0.15, bump_scale=900)
label_mat = principled('Катушка: наклейка', (0.86, 0.86, 0.84), rough=0.55)
ink_mat = principled('Катушка: надпись', (0.02, 0.02, 0.02), rough=0.5)

def winding_material(i, col):
    """Нить: тонкие витки вдоль оси + лёгкий перекрёст, глянец как у настоящего PLA"""
    m = principled(f'Нить {i}', col, rough=0.28)
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    b.inputs['Coat Weight'].default_value = 0.4
    b.inputs['Coat Roughness'].default_value = 0.15
    tc = nt.nodes.new('ShaderNodeTexCoord')
    rings = nt.nodes.new('ShaderNodeTexWave')
    rings.wave_type = 'BANDS'
    rings.bands_direction = 'Z'
    rings.inputs['Scale'].default_value = 38.0     # ~1,75 мм на виток при радиусе катушки
    rings.inputs['Distortion'].default_value = 0.6
    nt.links.new(tc.outputs['Object'], rings.inputs['Vector'])
    cross = nt.nodes.new('ShaderNodeTexWave')
    cross.wave_type = 'RINGS'
    cross.inputs['Scale'].default_value = 9.0
    nt.links.new(tc.outputs['Object'], cross.inputs['Vector'])
    mix = nt.nodes.new('ShaderNodeMath')
    mix.operation = 'MULTIPLY_ADD'
    mix.inputs[1].default_value = 0.85
    nt.links.new(rings.outputs['Fac'], mix.inputs[0])
    nt.links.new(cross.outputs['Fac'], mix.inputs[2])
    bump = nt.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.55
    nt.links.new(mix.outputs[0], bump.inputs['Height'])
    nt.links.new(bump.outputs['Normal'], b.inputs['Normal'])
    return m

def cyl(r, depth, z, mat, parent, verts=128, name='деталь'):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, vertices=verts, location=(0, 0, z))
    c = bpy.context.object
    c.name = name
    c.data.materials.append(mat)
    c.parent = parent
    return c

def bool_cut(target, cutter):
    mod = target.modifiers.new('окно', 'BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.solver = 'EXACT'
    mod.object = cutter
    cutter.hide_render = True
    cutter.hide_viewport = True

def build_spool(i, col):
    e = bpy.data.objects.new(f'Катушка {i}', None)
    scene.collection.objects.link(e)
    e.parent = spool_root
    W, R, T = 0.067, 0.1, 0.0028
    wind = cyl(0.083, W - 2 * T - 0.001, 0, winding_material(i, col), e, name='нить')
    bpy.ops.object.shade_smooth()
    hub = cyl(0.04, W - 0.002, 0, flange_mat, e, name='ступица')
    bore = cyl(0.0275, W + 0.01, 0, flange_mat, e, name='отверстие')
    bool_cut(hub, bore)
    for side in (-1, 1):
        z = side * (W / 2 - T / 2)
        fl = cyl(R, T, z, flange_mat, e, name='фланец')
        hole = cyl(0.0275, T * 3, z, flange_mat, e, name='отверстие фланца')
        bool_cut(fl, hole)
        for k in range(3):  # три окна-сектора, как у настоящей катушки
            a = k * 2 * math.pi / 3 + 0.3
            win = cyl(0.026, T * 3, z, flange_mat, e, verts=48, name='окно')
            win.location.x, win.location.y = math.cos(a) * 0.062, math.sin(a) * 0.062
            win.scale = (1.0, 1.35, 1.0)
            win.rotation_euler.z = a
            bool_cut(fl, win)
        for k in range(6):  # рёбра жёсткости на внешней стороне
            a = k * math.pi / 3
            bpy.ops.mesh.primitive_cube_add(size=1, location=(math.cos(a) * 0.065, math.sin(a) * 0.065, z + side * T * 0.9))
            rib = bpy.context.object
            rib.scale = (0.07, 0.003, 0.0018)
            rib.rotation_euler.z = a
            rib.data.materials.append(flange_mat)
            rib.parent = e
    # наклейка на внешней стороне фланца
    bpy.ops.mesh.primitive_plane_add(size=1, location=(0, -0.0, W / 2 + 0.0006))
    lab = bpy.context.object
    lab.scale = (0.05, 0.028, 1)
    lab.location.y = 0.0
    lab.location.x = 0.0
    lab.data.materials.append(label_mat)
    lab.parent = e
    lab.location = (0.0, -0.075 + 0.0, W / 2 + 0.0006)
    tcu = bpy.data.curves.new('надпись', 'FONT')
    tcu.body = 'N17 · PLA 1.75'
    tcu.font = font
    tcu.size = 0.0062
    tcu.align_x = 'CENTER'
    tob = bpy.data.objects.new('надпись', tcu)
    scene.collection.objects.link(tob)
    tob.parent = e
    tob.location = (0.0, -0.077, W / 2 + 0.0009)
    tcu.materials.append(ink_mat)
    return e

for i, col in enumerate(SPOOL_COLORS):
    spools.append(build_spool(i, col))
SPOOL_POS = [(0.4, 0.2, 0.3), (0.58, -0.02, 0.18), (0.33, -0.08, 0.46), (0.62, 0.26, 0.44)]
# ось катушек почти горизонтальна и смотрит вбок — к камере повёрнута намотка
for e, p, rot in zip(spools, SPOOL_POS, [(90, 0, 70), (80, 15, 110), (100, -10, 40), (85, 20, 95)]):
    e.location = p
    e.rotation_euler = Euler([math.radians(a) for a in rot])

# ---------- план настроений по слайдам (N17_PLAN): свет и дымка плавно перетекают ----------
PLAN = [int(x) for x in os.environ.get('N17_PLAN', '').replace('-', ',').split(',') if x]  # «4-2-2-1-2-4» или «4,2,2,1,2,4»
RIG = {}
if PLAN:
    quiet_lights()
    HAZE = any(m != 1 for m in PLAN)  # дымка нужна хоть на одном слайде — иначе объём не считаем
    if HAZE:
        volumetrics()
    camera_gradient((0.01, 0.01, 0.011), (0.002, 0.002, 0.0022), (0, 0, 1), -0.3, 0.6)
    bu = R @ Vector((0.35, 1.2, 1.0))
    RIG = {  # свет каждого настроения: (лампа, полная мощность, свечение в дымке)
        1: [(area('1 контур', tuple(bu), (0.95, 0.97, 1.0), 0, 0.9), 420, 0.0),
            (area('1 сверху', tuple(R @ Vector((0, -0.4, 1.3))), (1, 1, 1), 0, 1.4), 45, 0.0)],
        2: [(area('2 сверху', tuple(R @ Vector((0.1, -0.3, 1.4))), (1, 0.98, 0.95), 0, 1.4), 360, 0.5),
            (area('2 контур', tuple(bu), (0.9, 0.94, 1.0), 0, 1.0), 220, 0.5)],
        # 3 — печать: темнее всех, только мягкий широкий свет, чтобы не было бликов-засветов
        # свет стоит так, чтобы отражения в алюминиевом столе и дне уходили мимо камеры
        3: [(area('3 спереди сверху', tuple(R @ Vector((0.1, -1.0, 0.9))), (1, 0.97, 0.93), 0, 0.8, tuple(R @ Vector((0, 0, -0.05)))), 36, 0.0),
            (area('3 слева холодный', tuple(R @ Vector((-1.0, 0.1, 0.1))), (0.8, 0.88, 1.0), 0, 0.5, tuple(R @ Vector((0, 0, -0.05)))), 48, 0.0),
            (area('3 справа тёплый', tuple(R @ Vector((1.0, 0.2, 0.15))), (1, 0.86, 0.72), 0, 0.5, tuple(R @ Vector((0, 0, -0.05)))), 36, 0.0)],
        4: [(area('4 спереди', tuple(R @ Vector((0.5, -1.2, 0.4))), (1, 1, 1), 0, 1.5), 35, 0.0)],
    }
    back = light('4 из-за принтера', 'SPOT', tuple(R @ Vector((0.1, 1.6, 0.35))), (1.0, 0.96, 0.9), 0, 0.25)
    back.data.spot_size = math.radians(70)
    back.data.spot_blend = 1.0
    back.rotation_euler = (Vector((0, 0, 0)) - back.location).to_track_quat('-Z', 'Y').to_euler()
    RIG[4].append((back, 1000, 1.2))
    # стёкла корпуса не получают свет из-за принтера (иначе задняя стенка светится полосой)
    no_back = bpy.data.collections.new('Без заднего света')
    for ob in list(scene.objects):
        if ob.type == 'MESH' and any(sl.material == MATS['glass'] for sl in ob.material_slots):
            no_back.objects.link(ob)
    back.light_linking.receiver_collection = no_back
    for item in no_back.collection_objects:
        item.light_linking.link_state = 'EXCLUDE'
    for rig in RIG.values():
        for lamp, _, vf in rig:
            lamp.data.volume_factor = vf
    P3K = float(os.environ.get('N17_P3K', '1'))  # общая яркость света печати (для подбора)
    RIG[3] = [(lamp, power * P3K, vf) for lamp, power, vf in RIG[3]]
    # подсветка внутри корпуса: на печати почти гаснет — главным светом там становится раскалённое сопло
    LED_POWER = {1: 6.0, 2: 6.0, 3: 0.8, 4: 6.0}
    BOKEH_F = float(os.environ.get('N17_BOKEH', '2.0'))  # диафрагма на слайде печати: меньше — сильнее размытие
    # слайд магазина (катушки, sp = 4): лёгкое боке и мягкий ключевой свет — варианты задаются переменными
    S2_F = float(os.environ.get('N17_S2_F', '0'))          # диафрагма, 0 — без боке
    S2_FOCUS = int(os.environ.get('N17_S2_FOCUS', '0'))    # катушка в фокусе: 0 белая, 1 синяя, 2 зелёная, 3 красная
    S2_KEY = float(os.environ.get('N17_S2_KEY', '0'))      # мощность мягкого света спереди-слева
    s2_key = area('2 мягкий ключ', tuple(R @ Vector((0.2, -1.2, 0.9))), (1, 0.98, 0.95), 0, 2.0, tuple(R @ Vector((0.48, 0.12, 0.33))))
    s2_key.data.volume_factor = 0.0
    if HAZE:
        fog_world(0.0)
        FOG_NODE = [n for n in world.node_tree.nodes if n.type == 'PRINCIPLED_VOLUME'][0]
    FOG = {1: 0.0, 2: 0.012, 3: 0.0, 4: 0.0}
    # дымка «свет из-за принтера» — только за принтером: спереди ей нечего подсвечивать и отражаться в стекле
    BACK_FOG = 0.02
    bpy.ops.mesh.primitive_cube_add(size=1)
    back_box = bpy.context.object
    back_box.name = 'Дымка за принтером'
    back_box.parent = root
    back_box.location = (0, 2.3, 0)       # от 0,3 м за центром принтера и дальше
    back_box.scale = (8, 4, 8)
    bm = bpy.data.materials.new('Дымка за принтером')
    bm.use_nodes = True
    bnt = bm.node_tree
    bnt.nodes.remove(bnt.nodes['Principled BSDF'])
    BACK_VOL = bnt.nodes.new('ShaderNodeVolumePrincipled')
    BACK_VOL.inputs['Color'].default_value = (0.5, 0.52, 0.55, 1)
    BACK_VOL.inputs['Anisotropy'].default_value = 0.45
    BACK_VOL.inputs['Density'].default_value = 0.0
    bnt.links.new(BACK_VOL.outputs['Volume'], bnt.nodes['Material Output'].inputs['Volume'])
    back_box.data.materials.append(bm)

def apply_plan(sp):
    """Смешивает настроения соседних слайдов по позиции sp (0…5)"""
    if not PLAN:
        return
    i = min(len(PLAN) - 2, max(0, int(sp)))
    t = max(0.0, min(1.0, sp - i))
    t = t * t * (3 - 2 * t)
    w = {m: 0.0 for m in RIG}
    w[PLAN[i]] += 1 - t
    w[PLAN[i + 1]] += t
    for m, rig in RIG.items():
        for lamp, power, _ in rig:
            lamp.data.energy = power * w[m]
    led_bar.data.energy = sum(LED_POWER[m] * w[m] for m in RIG)
    # у слайда магазина стёкла прозрачнее: экранная трассировка иначе «отражает» в дверцах ореол из-за принтера столбом
    MATS['glass'].node_tree.nodes['Principled BSDF'].inputs['Alpha'].default_value = 0.28 - 0.18 * w.get(4, 0.0)
    # боке: на печати малая глубина резкости (фокус на столе с N17), на остальных слайдах всё резко
    blur = sum((1 / BOKEH_F if m == 3 else 0.0) * w[m] for m in RIG)
    w4 = (1 - t) if i == 4 else (t if i + 1 == 4 else 0.0)    # насколько мы у слайда магазина
    s2_key.data.energy = S2_KEY * w4
    if S2_F > 0:
        blur += w4 / S2_F
    cam_data.dof.use_dof = blur > 0.002
    cam_data.dof.focus_object = spools[S2_FOCUS] if S2_F > 0 and w4 > 0.5 else target
    cam_data.dof.aperture_fstop = 1 / max(blur, 0.002)
    if HAZE:
        FOG_NODE.inputs['Density'].default_value = sum(FOG[m] * w[m] for m in RIG)
        BACK_VOL.inputs['Density'].default_value = BACK_FOG * w.get(4, 0.0)

# ---------- карусель принтеров для слайда магазина (N17_CAROUSEL=1) ----------
# Три принтера на общем невидимом поворотном столе, по 120°: главный (красный Voron), синий Voron, Ender-3.
# Листание — поворот стола против часовой стрелки (если смотреть сверху) на 120°.
CAROUSEL = os.environ.get('N17_CAROUSEL') == '1'
TT_C = Vector((0.0, 0.72, 0.0))   # центр стола в координатах принтера — за главным принтером
turn = None
if CAROUSEL:

    bpy.context.view_layer.update()
    # катушки остаются на месте, стол их не вращает
    mw = spool_root.matrix_world.copy()
    spool_root.parent = None
    spool_root.matrix_world = mw
    turn = bpy.data.objects.new('Карусель', None)
    scene.collection.objects.link(turn)
    turn.matrix_world = R @ Matrix.Translation(TT_C)
    root.parent = turn
    root.matrix_parent_inverse = Matrix.Identity(4)
    root.matrix_basis = Matrix.Translation(-TT_C)

    def slot(angle):                 # место на столе: поворот вокруг центра стола
        return Matrix.Rotation(math.radians(angle), 4, 'Z') @ Matrix.Translation(-TT_C)

    SKIP = {'N17', 'Срез печати', 'Горячее сопло'}
    def clone_printer(name, angle, color=None):
        r2 = bpy.data.objects.new(name, None)
        scene.collection.objects.link(r2)
        r2.parent = turn
        r2.matrix_basis = slot(angle)
        mapping = {root: r2}
        mat2 = None
        if color:
            mat2 = MATS['red'].copy()
            mat2.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = color
        todo = list(root.children)
        while todo:
            ob = todo.pop(0)
            if ob.name.split('.')[0] in SKIP or ob is spool_root:
                continue
            o2 = ob.copy()
            scene.collection.objects.link(o2)
            o2.parent = mapping[ob.parent]
            o2.matrix_parent_inverse = ob.matrix_parent_inverse.copy()
            o2.matrix_basis = ob.matrix_basis.copy()
            if mat2 is not None and ob.type == 'MESH' and ob.data.materials and ob.data.materials[0] == MATS['red']:
                o2.material_slots[0].link = 'OBJECT'
                o2.material_slots[0].material = mat2
            mapping[ob] = o2
            todo.extend(ob.children)
        return r2

    # против часовой: следующий товар стоит на −120°, приезжает при повороте стола на +120°
    CLONES = [clone_printer('Voron синий', -120, (0.02, 0.09, 0.55, 1))]
    ENDER_DIR = os.environ.get('N17_ENDER', '')
    if ENDER_DIR:
        emeta = json.load(open(os.path.join(ENDER_DIR, 'meshes.json')))['meshes']
        eblob = np.fromfile(os.path.join(ENDER_DIR, 'meshes.bin'), dtype=np.uint8)
        eparts = {}
        for m in emeta:
            pp = np.frombuffer(eblob, np.float32, m['pos'][1], m['pos'][0]).reshape(-1, 3).astype(np.float64) * MM
            pp = np.stack([pp[:, 0], -pp[:, 2], pp[:, 1]], axis=1)
            tt = np.frombuffer(eblob, np.uint32, m['idx'][1], m['idx'][0]).reshape(-1, 3)
            kind = classify(m['color'])
            if kind == 'alu':
                kind = 'plastic'
            eparts.setdefault(kind, []).append((pp, tt))
        allp_e = np.concatenate([pp for parts in eparts.values() for pp, _ in parts])
        ec = (allp_e.min(0) + allp_e.max(0)) / 2
        e_root = bpy.data.objects.new('Ender-3 карусель', None)
        scene.collection.objects.link(e_root)
        e_root.parent = turn
        e_root.matrix_basis = slot(-240)
        CLONES.append(e_root)
    for c in CLONES:
        c['base'] = [list(r) for r in c.matrix_basis]
        for kind, parts in eparts.items():
            make(f'ender-car-{kind}', [(pp - ec + CENTER, tt) for pp, tt in parts], MATS[kind], e_root)

def show_neighbours(sp):
    """соседние принтеры карусели — только у слайда магазина; дальше плавно уходят вниз за кадр"""
    if turn is None:
        return
    near = max(0.0, 1.0 - abs(sp - 3) / 0.9)
    near = near * near * (3 - 2 * near)
    for c in CLONES:
        c.matrix_basis = Matrix.Translation((0, 0, -1.8 * (1 - near))) @ Matrix(c['base'])

def set_turn(theta):
    """поворот стола карусели, градусы (против часовой при росте)"""
    if turn is not None:
        turn.matrix_world = R @ Matrix.Translation(TT_C) @ Matrix.Rotation(math.radians(theta), 4, 'Z')

# ---------- позы камеры (в координатах принтера) ----------
POSES = [
    ((0.71, -1.87, 0.28), (0.0, 0.0, -0.02), 50),       # 0 главная: принтер целиком
    ((0.14, -0.62, -0.1), (0.01, -0.2, -0.2), 50),      # 1 расчёт: экран спереди внизу
    ((0.07, -0.52, -0.01), (BED_C.x, BED_C.y, BED_TOP + 0.03), 38),  # 2 печать сквозь дверцы
    ((-0.19, -1.95, 0.07), (-0.19, 0.0, 0.0), 50) if CAROUSEL else ((0.3, -1.55, 0.1), (0.0, 0.0, 0.0), 50),  # 3 витрина: в карусели — в лоб, принтер правее центра
    ((1.15, -0.75, 0.42), (0.48, 0.12, 0.33), 50),      # 4 катушки
    ((-0.7, -1.45, -0.72), (0.0, 0.0, -0.02), 50),      # 5 контакты: снизу
]
PREVIEW = os.environ.get('N17_PREVIEW') == '1'  # черновик: меньше кадров, ниже разрешение
STEP = int(os.environ.get('N17_STEP', '8' if PREVIEW else '24'))  # кадров между слайдами

def pose(i):
    loc, tgt, lens = POSES[i]
    return R @ Vector(loc), R @ Vector(tgt), lens

def smoother(t):
    return t * t * t * (t * (t * 6 - 15) + 10)

def place_transition(f):
    """f — номер кадра пролёта, 0..STEP*5"""
    i = min(len(POSES) - 2, f // STEP)
    t = smoother((f - i * STEP) / STEP)
    (a, at, al), (b, bt, bl) = pose(i), pose(i + 1)
    cam.location = a.lerp(b, t)
    target.location = at.lerp(bt, t)
    cam_data.lens = al + (bl - al) * t
    sp = f / STEP
    apply_plan(sp)
    show_neighbours(sp)
    o = max(0, min(1, (sp - 1.05) / 0.4)) * (1 - max(0, min(1, (sp - 2.55) / 0.4)))
    o = o * o * (3 - 2 * o)
    G['doorL'].rotation_euler.z = math.radians(-105) * o
    G['doorR'].rotation_euler.z = math.radians(105) * o
    done = sp < 2.0  # слайды идут 6→1: после печати (расчёт, главная — sp < 2) деталь стоит на столе
    set_cut(BED_TOP + (LET_H + 0.002 if done else -0.01))
    head_to(TEXT_ORIGIN + Vector((0.06, -0.06, LET_H + 0.03 if done else 0.04)))
    hot_mat.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = 0

LAYERS = 30
PRINT_FRAMES = int(os.environ.get('N17_PRINT_FRAMES', '48' if PREVIEW else '192'))

# печать по времени: подъезд к старту → слои → парковка (стыкуется с пролётами без скачка)
PRINT_A, PRINT_B = 0.06, 0.90   # доли ролика; те же числа в src/js/main.js
HEAD_PRE = Vector((0.06, -0.06, 0.04))            # где голова в пролёте до печати (магазин и дальше, sp > 2)
HEAD_PARK = Vector((0.06, -0.06, LET_H + 0.03))   # где голова в пролёте после печати (расчёт, главная, sp < 2)

def print_head(q):
    """q — 0..1 доля самой печати: точка сопла и высота среза"""
    lay = min(LAYERS - 1, int(q * LAYERS))
    within = q * LAYERS - lay
    path = layer_path((lay + 0.5) / LAYERS * LET_H) or [Vector((0, 0)), Vector((0, 0))]
    pt = along(path, within)
    return Vector((pt.x, pt.y, (lay + 1) / LAYERS * LET_H)), (lay + within) / LAYERS * LET_H

def place_print(f):
    """f — 0..PRINT_FRAMES-1: камера у стола, голова подъезжает, печатает слой за слоем и паркуется"""
    p = f / (PRINT_FRAMES - 1)
    cam.location, target.location, cam_data.lens = pose(2)
    # наезд и возврат: первый и последний кадр совпадают с кадром пролёта
    cam.location = target.location.lerp(cam.location, 1 - 0.06 * math.sin(math.pi * p))
    G['doorL'].rotation_euler.z = math.radians(-105)
    G['doorR'].rotation_euler.z = math.radians(105)
    hot = 40
    if p < PRINT_A:                       # подъезд к началу первого слоя, сопло разогревается
        u = smoother(p / PRINT_A)
        first, _ = print_head(0)
        head = HEAD_PRE.lerp(first, u)
        cut = -0.01
        hot = 40 * u
    elif p <= PRINT_B:                    # печать
        head, cut = print_head((p - PRINT_A) / (PRINT_B - PRINT_A))
    else:                                 # готово: голова уходит в парковку, сопло остывает
        u = smoother((p - PRINT_B) / (1 - PRINT_B))
        last, _ = print_head(1)
        head = last.lerp(HEAD_PARK, u)
        cut = LET_H + 0.002
        hot = 40 * (1 - u)
    head_to(TEXT_ORIGIN + head)
    set_cut(BED_TOP + cut)
    spin_fan(f * 23.0)          # вентилятор головы крутится, пока принтер печатает
    show_neighbours(2)
    hot_mat.node_tree.nodes['Principled BSDF'].inputs['Emission Strength'].default_value = hot
    apply_plan(2)

# отладка: N17_DIAG=noglass — спрятать стёкла (найти, откуда блик)
DIAG = os.environ.get('N17_DIAG', '')
if DIAG:
    for ob in scene.objects:
        if ob.type == 'MESH' and any(sl.material == MATS['glass'] for sl in ob.material_slots):
            door = ob.parent is not None and ob.parent.name.startswith('door') or 'door' in ob.name
            if DIAG == 'noglass' or (DIAG == 'nodoors' and door) or (DIAG == 'nopanels' and not door):
                ob.hide_render = True

# ---------- рендер ----------
ENGINE = os.environ.get('N17_ENGINE', 'EEVEE')
if ENGINE == 'CYCLES':
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    # Mac — Metal, ПК с NVIDIA — OptiX (быстрее CUDA на RTX)
    prefs.compute_device_type = 'OPTIX' if sys.platform == 'win32' else 'METAL'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type != 'CPU'
    print('устройства', [(d.name, d.type, d.use) for d in prefs.devices], flush=True)
    scene.cycles.device = 'GPU'
    scene.cycles.samples = int(os.environ.get('N17_SAMPLES', '64'))
    scene.cycles.use_denoising = True
    scene.cycles.denoiser = 'OPENIMAGEDENOISE'
    scene.cycles.max_bounces = 8
    scene.cycles.transmission_bounces = 8
else:
    # EEVEE с трассировкой: в десятки раз быстрее Cycles, для чёрной пустоты с неоном разницы почти нет
    scene.render.engine = 'BLENDER_EEVEE'
    ee = scene.eevee
    ee.taa_render_samples = 16 if PREVIEW else 64
    ee.use_raytracing = True
    ee.ray_tracing_options.resolution_scale = '1'
    ee.ray_tracing_options.trace_max_roughness = 0.6  # отражения и на шероховатом металле
    ee.ray_tracing_options.use_denoise = True
    if DIAG == 'probe':
        ee.ray_tracing_method = 'PROBE'
    ee.use_shadows = True
    ee.shadow_ray_count = 2
    ee.shadow_step_count = 8
    ee.fast_gi_method = 'GLOBAL_ILLUMINATION'
    ee.use_fast_gi = True
    # стекло с пропусканием в EEVEE выходит невидимым — делаем дымчатый акрил: полупрозрачный оттенок + глянцевый лак,
    # который ловит неон и даёт блики, как настоящие панели Voron
    g = MATS['glass']
    gb = g.node_tree.nodes['Principled BSDF']
    gb.inputs['Transmission Weight'].default_value = 0.0
    gb.inputs['Base Color'].default_value = (0.03, 0.04, 0.05, 1)
    gb.inputs['Alpha'].default_value = 0.28
    gb.inputs['Roughness'].default_value = 0.04
    gb.inputs['Coat Weight'].default_value = 1.0
    gb.inputs['Coat Roughness'].default_value = 0.02
    gb.inputs['Specular IOR Level'].default_value = 0.9
    # полупрозрачное стекло (BLENDED); N17_GLASS=DITHERED — другой способ прозрачности
    g.surface_render_method = os.environ.get('N17_GLASS', 'BLENDED')
    g.use_backface_culling = False
scene.render.resolution_x = 960 if PREVIEW else 1920
scene.render.resolution_y = 600 if PREVIEW else 1200
scene.render.image_settings.file_format = 'PNG'
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Punchy'

import time

def save(name):
    scene.render.filepath = os.path.join(OUT, name)
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    print(f'{name} за {time.time() - t0:.0f} с', flush=True)

if MODE == 'bg':
    tag = f'фон{BG}'
    place_transition(0)
    save(f'{tag}-главная.png')
    place_transition(3 * STEP)
    save(f'{tag}-магазин.png')
elif MODE == 'light':
    tag = f'свет{LIGHT}'
    place_transition(0)
    save(f'{tag}-главная.png')
    place_print(PRINT_FRAMES * 2 // 3)
    save(f'{tag}-печать.png')
    place_transition(3 * STEP)
    save(f'{tag}-магазин.png')
    place_transition(4 * STEP)
    save(f'{tag}-катушки.png')
elif MODE == 'test':
    for f in ONLY or [0, 48]:
        place_transition(f)
        save(f'test-t{f:03d}.png')
    place_print(PRINT_FRAMES // 2)
    save('test-print.png')
elif MODE == 'transition':
    for f in ONLY or range(STEP * 5 + 1):
        place_transition(f)
        save(f't{f:03d}.png')
elif MODE == 'print':
    for f in ONLY or range(PRINT_FRAMES):
        place_print(f)
        save(f'p{f:03d}.png')
elif MODE == 'products':
    # витрина: кадр того же ракурса, что слайд магазина, с другим товаром
    ENDER = argv[3] if len(argv) > 3 else None
    place_transition(3 * STEP)
    # 1) Voron с синими печатными деталями
    red = MATS['red'].node_tree.nodes['Principled BSDF'].inputs['Base Color']
    keep = tuple(red.default_value)
    red.default_value = (0.02, 0.09, 0.55, 1)
    save('s000.png')
    red.default_value = keep
    # 2) Creality Ender-3 (официальный CAD): Y вверх, перед в +Z → в Blender (x, −z, y)
    if ENDER:
        emeta = json.load(open(os.path.join(ENDER, 'meshes.json')))['meshes']
        eblob = np.fromfile(os.path.join(ENDER, 'meshes.bin'), dtype=np.uint8)
        eparts = {}
        for m in emeta:
            p = np.frombuffer(eblob, np.float32, m['pos'][1], m['pos'][0]).reshape(-1, 3).astype(np.float64) * MM
            p = np.stack([p[:, 0], -p[:, 2], p[:, 1]], axis=1)
            t = np.frombuffer(eblob, np.uint32, m['idx'][1], m['idx'][0]).reshape(-1, 3)
            kind = classify(m['color'])
            if kind == 'alu':
                kind = 'plastic'  # в CAD Creality белым помечен чёрный пластик
            eparts.setdefault(kind, []).append((p, t))
        allp = np.concatenate([p for parts in eparts.values() for p, _ in parts])
        ec = (allp.min(0) + allp.max(0)) / 2
        eroot = bpy.data.objects.new('Ender-3', None)
        scene.collection.objects.link(eroot)
        eroot.rotation_euler = root.rotation_euler
        for kind, parts in eparts.items():
            ob = make(f'ender-{kind}', [(p - ec + CENTER, t) for p, t in parts], MATS[kind], eroot)
        for ob in root.children_recursive:
            if ob.type == 'MESH':
                ob.hide_render = True
        spool_root.hide_render = False
        for ob in spool_root.children_recursive:
            ob.hide_render = False
        save('s001.png')
elif MODE == 'catalog':
    # картинки для мини-каталога: каждый предмет отдельно, чёрный фон, студийный свет вокруг предмета
    ENDER = argv[3] if len(argv) > 3 else None
    place_transition(0)
    for rig in RIG.values():
        for lamp, _, _ in rig:
            lamp.data.energy = 0
    cam_data.dof.use_dof = False
    G['doorL'].rotation_euler.z = 0
    G['doorR'].rotation_euler.z = 0
    key = area('кат ключ', (0, 0, 0), (1, 0.97, 0.93), 0, 1.6)
    rim = area('кат контур', (0, 0, 0), (0.85, 0.9, 1.0), 0, 1.0)
    fil = area('кат заливка', (0, 0, 0), (1, 1, 1), 0, 2.0)

    def studio(center, k=1.0):
        """три лампы вокруг предмета; k — масштаб расстояний и мощности под размер предмета"""
        for lamp, off, pw in ((key, (-0.8, -1.0, 0.8), 260), (rim, (0.7, 0.9, 0.6), 220), (fil, (0.9, -0.7, 0.0), 50)):
            lamp.location = center + R @ (Vector(off) * k)
            lamp.rotation_euler = (center - lamp.location).to_track_quat('-Z', 'Y').to_euler()
            lamp.data.energy = pw * k * k

    def shoot(name, cam_loc, tgt, lens, res):
        cam.location, target.location, cam_data.lens = cam_loc, tgt, lens
        scene.render.resolution_x, scene.render.resolution_y = res
        bpy.context.view_layer.update()
        save(name)

    def show(printer=True, spool=None, doors=True):
        for ob in root.children_recursive:
            if ob.type == 'MESH':
                ob.hide_render = not printer
        for grp in ('doorL', 'doorR'):
            for ob in G[grp].children_recursive:
                if ob.type == 'MESH':
                    ob.hide_render = not (printer and doors)
            if G[grp].type == 'MESH':
                G[grp].hide_render = not (printer and doors)
        for i, e in enumerate(spools):
            for ob in [e, *e.children_recursive]:
                if ob.type in ('MESH', 'FONT', 'CURVE'):
                    ob.hide_render = spool != i

    lp = lambda v: R @ Vector(v)
    O = lp((0, 0, -0.02))
    PORTRAIT = (1000, 1250)
    WIDE = (1600, 1000)

    # принтеры
    show(printer=True)
    led_bar.data.energy = 3
    studio(O, 1.2)
    shoot('cat-voron.png', lp((0.62, -1.12, 0.2)), O, 50, PORTRAIT)
    red = MATS['red'].node_tree.nodes['Principled BSDF'].inputs['Base Color']
    keep = tuple(red.default_value)
    red.default_value = (0.02, 0.09, 0.55, 1)
    shoot('cat-voron-blue.png', lp((0.62, -1.12, 0.2)), O, 50, PORTRAIT)
    red.default_value = keep

    # голова с хотэндом и стол — без дверец
    show(printer=True, doors=False)
    set_cut(BED_TOP - 0.01)
    head_to(TEXT_ORIGIN + Vector((0.0, -0.02, 0.09)))
    bpy.context.view_layer.update()
    pts = [ob.matrix_world @ Vector(c) for ob in G['carriage'].children_recursive if ob.type == 'MESH' for c in ob.bound_box]
    hc = sum(pts, Vector()) / len(pts)
    studio(hc, 0.5)
    shoot('cat-hotend.png', hc + lp((0.1, -0.3, 0.04)) - lp((0, 0, 0)), hc, 50, WIDE)
    bed = lp((BED_C.x, BED_C.y, BED_TOP))
    head_to(TEXT_ORIGIN + Vector((0.06, -0.06, 0.2)))
    studio(bed, 0.7)
    shoot('cat-bed.png', lp((BED_C.x + 0.06, BED_C.y - 0.34, BED_TOP + 0.36)), bed + (lp((0, 0.02, 0)) - lp((0, 0, 0))), 40, WIDE)

    # катушки: каждая отдельно, крупно и чуть сбоку
    led_bar.data.energy = 0
    for i in range(len(spools)):
        show(printer=False, spool=i)
        bpy.context.view_layer.update()
        e = spools[i]
        c = e.matrix_world.translation.copy()
        axis = (e.matrix_world.to_3x3() @ Vector((0, 0, 1))).normalized()
        up = (lp((0, 0, 1)) - lp((0, 0, 0))).normalized()
        side = axis.cross(up).normalized()
        if side.dot(lp((0, -1, 0)) - lp((0, 0, 0))) < 0:   # смотрим со стороны зрителя
            side = -side
        # три четверти: сбоку видна намотка пластика, с торца — окна фланца
        studio(c, 0.5)
        shoot(f'cat-spool{i}.png', c + side * 0.46 + axis * 0.3 + up * 0.1, c, 50, WIDE)

    # Ender-3
    if ENDER:
        emeta = json.load(open(os.path.join(ENDER, 'meshes.json')))['meshes']
        eblob = np.fromfile(os.path.join(ENDER, 'meshes.bin'), dtype=np.uint8)
        eparts = {}
        for m in emeta:
            p = np.frombuffer(eblob, np.float32, m['pos'][1], m['pos'][0]).reshape(-1, 3).astype(np.float64) * MM
            p = np.stack([p[:, 0], -p[:, 2], p[:, 1]], axis=1)
            t = np.frombuffer(eblob, np.uint32, m['idx'][1], m['idx'][0]).reshape(-1, 3)
            kind = classify(m['color'])
            if kind == 'alu':
                kind = 'plastic'
            eparts.setdefault(kind, []).append((p, t))
        allp = np.concatenate([p for parts in eparts.values() for p, _ in parts])
        ec = (allp.min(0) + allp.max(0)) / 2
        eroot = bpy.data.objects.new('Ender-3', None)
        scene.collection.objects.link(eroot)
        eroot.rotation_euler = root.rotation_euler
        for kind, parts in eparts.items():
            make(f'ender-{kind}', [(p - ec + CENTER, t) for p, t in parts], MATS[kind], eroot)
        show(printer=False)
        studio(O, 1.2)
        bpy.context.view_layer.update()
        ep = [ob.matrix_world @ Vector(c) for ob in eroot.children_recursive if ob.type == 'MESH' for c in ob.bound_box]
        eo = sum(ep, Vector()) / len(ep)
        studio(eo, 1.0)
        shoot('cat-ender3.png', eo + lp((0.42, -0.78, 0.14)) - lp((0, 0, 0)), eo, 50, PORTRAIT)
elif MODE == 'carousel':
    # кадры поворота стола: c000 — главный принтер спереди, через CAR кадров — следующий, 3·CAR — снова первый
    CAR = int(os.environ.get('N17_CAR_STEP', '36'))
    frames_list = ONLY or range(3 * CAR + 1)
    for f in frames_list:
        place_transition(3 * STEP)
        k, u = divmod(f, CAR)
        set_turn(120.0 * (k + smoother(u / CAR)))
        save(f'c{f:03d}.png')
