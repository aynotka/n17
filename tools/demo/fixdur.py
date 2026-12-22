# Вписывает длительность (Duration) в WebM от MediaRecorder — без неё плеер не знает длину ролика.
import struct, sys
src, dst = sys.argv[1], sys.argv[2]
b = bytearray(open(src, 'rb').read())
def vint(pos):  # размер/ID переменной длины → (значение, длина)
    first = b[pos]; n = 1; mask = 0x80
    while not first & mask: mask >>= 1; n += 1
    v = first & (mask - 1)
    for i in range(1, n): v = (v << 8) | b[pos + i]
    return v, n, (v == (1 << (7 * n)) - 1)
def rid(pos):
    first = b[pos]; n = 1; mask = 0x80
    while not first & mask: mask >>= 1; n += 1
    return int.from_bytes(b[pos:pos + n], 'big'), n
def enc_size(v):
    for n in range(1, 9):
        if v < (1 << (7 * n)) - 1: return ((1 << (7 * n)) | v).to_bytes(n, 'big') if n < 8 else (0x01 << 56 | v).to_bytes(8, 'big')
pos = 0
eid, n = rid(pos); assert eid == 0x1A45DFA3; sz, m, _ = vint(pos + n); pos += n + m + sz
eid, n = rid(pos); assert eid == 0x18538067, hex(eid); sz, m, unknown = vint(pos + n)
seg_data = pos + n + m
# проходим кластеры: последний таймкод
p = seg_data; info = None; last = 0; scale = 1000000
while p < len(b) - 8:
    eid, n = rid(p); sz, m, unk = vint(p + n); body = p + n + m
    if eid == 0x1549A966: info = (p, n, m, sz)
    if eid == 0x1F43B675:
        q = body; ctc = 0; end = len(b) if unk else body + sz
        while q < end - 4:
            e2, n2 = rid(q); s2, m2, u2 = vint(q + n2); b2 = q + n2 + m2
            if e2 == 0xE7: ctc = int.from_bytes(b[b2:b2 + s2], 'big')
            elif e2 in (0xA3, 0xA1):
                tn, tl, _ = vint(b2); rel = struct.unpack('>h', b[b2 + tl:b2 + tl + 2])[0]; last = max(last, ctc + rel)
            elif e2 == 0xA0:  # BlockGroup → Block
                r = b2
                while r < b2 + s2:
                    e3, n3 = rid(r); s3, m3, _ = vint(r + n3); b3 = r + n3 + m3
                    if e3 == 0xA1:
                        tn, tl, _ = vint(b3); rel = struct.unpack('>h', b[b3 + tl:b3 + tl + 2])[0]; last = max(last, ctc + rel)
                    r = b3 + s3
            elif e2 == 0x1F43B675: break
            if u2: break
            q = b2 + s2
        p = q if unk else body + sz
        continue
    if unk: break
    p = body + sz
assert info, 'нет Info'
ip, n, m, sz = info; body = ip + n + m
# проверяем, что Duration ещё нет; читаем TimecodeScale
q = body
while q < body + sz:
    e2, n2 = rid(q); s2, m2, _ = vint(q + n2)
    assert e2 != 0x4489, 'Duration уже есть'
    if e2 == 0x2AD7B1: scale = int.from_bytes(b[q + n2 + m2:q + n2 + m2 + s2], 'big')
    q += n2 + m2 + s2
dur = last + 40  # + один кадр
newbody = bytes(b[body:body + sz]) + bytes([0x44, 0x89, 0x88]) + struct.pack('>d', float(dur))
newinfo = bytes([0x15, 0x49, 0xA9, 0x66]) + enc_size(len(newbody)) + newbody
out = bytes(b[:ip]) + newinfo + bytes(b[body + sz:])
open(dst, 'wb').write(out)
print('длительность', dur * scale / 1e9, 'с')
