#!/usr/bin/env python3
"""faceid.py - is the drawn character the LIBRARY character?

Every other gate measures size, order and background. None measures identity, which is how a moustache
slipped into a page unnoticed. main 17 Dec 06:44: keep it simple - the moustache is a SEPARATE DARK BLOB
in the band between the base of the nose and the mouth line. A clean face has one thin narrow mouth line
there (or none); a moustache is one WIDE dark blob, much wider than tall.

Per panel: the face box (measured on a 440-tall copy, the same way build_page3 does), then the dark blobs
in the lower half of it, and the widest blob's width as a fraction of the face width.

usage: python3 scripts/faceid.py page.png [...]      exit 3 if a panel is not measured
"""
import sys
import numpy as np
from PIL import Image

sys.path.insert(0, 'scripts')
CW = 560


_B3 = {}


def face_box(cell):
    """the same face box build_page3 uses, imported from it so the gate cannot drift from the builder"""
    if not _B3:
        src = open('scripts/build_page3.py').read().split('\ndef main(')[0]
        _B3['__file__'] = 'scripts/build_page3.py'; _B3['__name__'] = 'b3'
        exec(src, _B3)
    f = _B3['face_box'](cell)
    return None if not f else f['box']


def dark_blobs(mask, min_px=5):
    h, w = mask.shape
    seen = np.zeros_like(mask, bool)
    out = []
    for y in range(h):
        row = mask[y]
        for x in range(w):
            if row[x] and not seen[y, x]:
                stack = [(y, x)]; seen[y, x] = True
                xs = []; ys = []
                while stack:
                    cy, cx = stack.pop(); xs.append(cx); ys.append(cy)
                    for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        ny, nx = cy + dy, cx + dx
                        if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                            seen[ny, nx] = True; stack.append((ny, nx))
                if len(xs) >= min_px:
                    out.append((len(xs), min(xs), min(ys), max(xs) - min(xs) + 1, max(ys) - min(ys) + 1))
    return out


def analyse(cell):
    box = face_box(cell)
    if box is None:
        return None
    x0, y0, x1, y1 = box
    fw, fh = x1 - x0, y1 - y0
    if fw < 12 or fh < 12:
        return None
    A = np.asarray(cell.convert('RGB')).astype(int)
    # the band between the nose base and the chin: 55%..90% of the face box height
    band = A[y0 + int(fh * 0.55):y0 + int(fh * 0.92), x0:x1]
    dark = band.mean(axis=2) < 95
    blobs = sorted(dark_blobs(dark, 5), key=lambda b: -b[3])
    if not blobs:
        return dict(fw=fw, fh=fh, blobs=0, wide=0.0, h=0, w=0)
    _, _, _, w, h = blobs[0]
    return dict(fw=fw, fh=fh, blobs=len(blobs), wide=round(100.0 * w / fw, 1), h=h, w=w)


def main():
    bad = 0
    for p in sys.argv[1:]:
        im = Image.open(p).convert('RGB')
        cells = [im.crop((i * 584, 0, i * 584 + CW, 440)) for i in range(3)] if im.size[0] > 600 else [im]
        print('== %s' % p.split('/')[-1])
        for n, c in zip(('END', 'KEY', 'START'), cells):
            d = analyse(c)
            if d is None:
                print('   %-5s NOT MEASURED (no face box)' % n); bad += 1; continue
            flag = '  <-- WIDE DARK BLOB (moustache-shaped)' if d['wide'] >= 45 else ''
            print('   %-5s face %3dx%-3d  dark blobs %d  widest %3d px = %4.1f%% of the face width, %d px tall%s'
                  % (n, d['fw'], d['fh'], d['blobs'], d['w'], d['wide'], d['h'], flag))
    sys.exit(3 if bad else 0)


main()
