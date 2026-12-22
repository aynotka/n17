"""STEP → промежуточный дамп (meshes.json + meshes.bin) через OpenCascade (пакет cadquery-ocp).

Нужен для сборок, которые occt-import-js не разбивает на треугольники.
Сохраняет дерево сборки: у каждой детали путь из имён узлов («Gantry/Toolhead/...») и цвет.
Запуск: python -I tools/step-dump-ocp.py <файл.step> <папка-выхода> [точность мм=0.5]
"""
import json
import os
import sys
import time

import numpy as np
from OCP.BRep import BRep_Tool
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.Quantity import Quantity_Color
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_ColorTool, XCAFDoc_ColorType, XCAFDoc_DocumentTool

src, out_dir = sys.argv[1], sys.argv[2]
defl = float(sys.argv[3]) if len(sys.argv) > 3 else 0.5
os.makedirs(out_dir, exist_ok=True)

t0 = time.time()
doc = TDocStd_Document(TCollection_ExtendedString('doc'))
reader = STEPCAFControl_Reader()
reader.SetColorMode(True)
reader.SetNameMode(True)
if reader.ReadFile(src) != 1:
    sys.exit('не удалось прочитать STEP')
reader.Transfer(doc)
shapes = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
colors = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
print(f'прочитано за {time.time() - t0:.0f} с', flush=True)


def name_of(label):
    attr = TDataStd_Name()
    if label.FindAttribute(TDataStd_Name.GetID_s(), attr):
        return attr.Get().ToExtString()
    return ''


def color_of(label, inherited):
    c = Quantity_Color()
    for kind in (XCAFDoc_ColorType.XCAFDoc_ColorSurf, XCAFDoc_ColorType.XCAFDoc_ColorGen):
        if XCAFDoc_ColorTool.GetColor_s(label, kind, c):  # цвет, записанный на узле сборки
            return [round(c.Red(), 4), round(c.Green(), 4), round(c.Blue(), 4)]
    return inherited


proto_cache = {}  # одинаковые детали (винты, гайки) разбиваем на треугольники один раз


def triangles_of(label):
    key = label.Tag()
    if key in proto_cache:
        return proto_cache[key]
    shape = shapes.GetShape_s(label)
    BRepMesh_IncrementalMesh(shape, defl, False, 0.5, True)
    pos, idx, base = [], [], 0
    exp = TopExp_Explorer(shape, TopAbs_FACE)
    while exp.More():
        face = TopoDS.Face_s(exp.Current())
        loc = TopLoc_Location()
        tri = BRep_Tool.Triangulation_s(face, loc)
        if tri is not None:
            trsf = loc.Transformation()
            n = tri.NbNodes()
            for i in range(1, n + 1):
                p = tri.Node(i).Transformed(trsf)
                pos.append((p.X(), p.Y(), p.Z()))
            rev = face.Orientation() == TopAbs_REVERSED
            for i in range(1, tri.NbTriangles() + 1):
                a, b, c = tri.Triangle(i).Get()
                idx.append((base + a - 1, base + c - 1, base + b - 1) if rev else (base + a - 1, base + b - 1, base + c - 1))
            base += n
        exp.Next()
    res = (np.array(pos, dtype=np.float64).reshape(-1, 3), np.array(idx, dtype=np.uint32).reshape(-1, 3))
    proto_cache[key] = res
    return res


def matrix_of(loc):
    t = loc.Transformation()
    m = np.eye(4)
    for r in range(3):
        for c in range(4):
            m[r, c] = t.Value(r + 1, c + 1)
    return m


meta, chunks, offset = [], [], 0


def emit(label, m, path, color):
    global offset
    pos, idx = triangles_of(label)
    if len(idx) == 0:
        return
    p = (np.c_[pos, np.ones(len(pos))] @ m.T)[:, :3].astype(np.float32)
    rec = {'name': path[-1] if path else '', 'path': '/'.join(path), 'color': color}
    b = p.tobytes()
    rec['pos'] = [offset, p.size]
    chunks.append(b)
    offset += len(b)
    i = idx.astype(np.uint32).tobytes()
    rec['idx'] = [offset, idx.size]
    chunks.append(i)
    offset += len(i)
    meta.append(rec)


def walk(label, m, path, color):
    color = color_of(label, color)
    if shapes.IsAssembly_s(label):
        comps = TDF_LabelSequence()
        shapes.GetComponents_s(label, comps)
        for k in range(1, comps.Length() + 1):
            comp = comps.Value(k)
            ref = TDF_Label()
            shapes.GetReferredShape_s(comp, ref)
            cm = m @ matrix_of(shapes.GetLocation_s(comp))
            nm = name_of(comp) or name_of(ref)
            walk(ref, cm, path + [nm], color_of(comp, color))
    else:
        emit(label, m, path, color)


free = TDF_LabelSequence()
shapes.GetFreeShapes(free)
for k in range(1, free.Length() + 1):
    lab = free.Value(k)
    walk(lab, matrix_of(shapes.GetLocation_s(lab)), [name_of(lab)], color_of(lab, None))

with open(os.path.join(out_dir, 'meshes.bin'), 'wb') as f:
    for c in chunks:
        f.write(c)
with open(os.path.join(out_dir, 'meshes.json'), 'w') as f:
    json.dump({'meshes': meta}, f, ensure_ascii=False)
tris = sum(r['idx'][1] // 3 for r in meta)
print(f'деталей {len(meta)}, треугольников {tris}, уникальных форм {len(proto_cache)}, {offset / 1e6:.0f} МБ, всего {time.time() - t0:.0f} с')
