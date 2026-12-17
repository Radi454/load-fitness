"""compose_fixed.py — the seam-free composer (main's 01:17 fix).

usage: python3 compose_fixed.py start.png key.png end.png out-grid.png
       [FLOOR=236] [CH=440] [CW=560] [GROUND=406] [TOPMIN=0.035]

Why the old path left a seam: a crop was pasted into a cell filled with a different grey, and the
source render carries a faint vignette, so the crop's own background never matched the cell floor.
Here every source pixel that is background is FLATTENED to the exact cell floor colour first, then
one shared crop and one shared scale are applied to all three cells, so the pasted region and the
cell are the same colour by construction. Background is then re-checked on the finished grid.
"""
import subprocess
import sys
import numpy as np
from PIL import Image, ImageDraw

args = [a for a in sys.argv[1:] if '=' not in a]
kw = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
start, key, end, out = args[:4]
FLOOR = int(kw.get('FLOOR', 236))
CW, CH, GROUND = int(kw.get('CW', 560)), int(kw.get('CH', 440)), int(kw.get('GROUND', 406))
TOPMIN = float(kw.get('TOPMIN', 0.035))
GAP = 24
FLOORC = (FLOOR, FLOOR, FLOOR)


def flatten(p):
    """Flatten the render background AND its soft shadow to the cell floor.

    The shadow is a neutral grey gradient connected to the frame border, so a
    border-connected flood (PIL floodfill with a tolerance) removes it without
    touching enclosed light areas such as the white tank top.
    """
    im = Image.open(p).convert('RGB')
    A = np.array(im)
    h, w = A.shape[:2]
    for thresh in (55, 85):   # second pass catches the darker core of the drop shadow
        for seed in ((0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)):
            ImageDraw.floodfill(im, seed, FLOORC, thresh=thresh)
    flat = np.array(im)
    near = np.abs(flat.astype(np.int16) - np.array(FLOORC)).max(axis=2) <= 3
    flat[near] = FLOOR
    return flat, near


ims, bbs, anchors = [], [], []
for p in (start, key, end):
    flat, near = flatten(p)
    ink = ~near
    ys, xs = np.where(ink)
    bbs.append((int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())))
    ims.append(flat)
    # ground anchor: the lowest non-floor row inside the central band of the frame, where the
    # shoes are. The loaded plates sit lower and to the side (nearer the camera), so the plain
    # lowest-ink row would pin a plate and lift the whole body off the ground line.
    h, w = flat.shape[:2]
    band = ink[:, int(0.30 * w):int(0.62 * w)]
    rows = np.where(band.any(axis=1))[0]
    anchors.append(int(rows.max()))
X0 = min(b[0] for b in bbs); Y0 = min(b[1] for b in bbs)
X1 = max(b[2] for b in bbs); Y1 = max(b[3] for b in bbs)
ch, cw = Y1 - Y0 + 1, X1 - X0 + 1
top_min = int(round(TOPMIN * CH))
s = min((GROUND - top_min) / float(ch), (CW - 30) / float(cw))
cells = []
for i, A in enumerate(ims, 1):
    c = Image.fromarray(A[Y0:Y1 + 1, X0:X1 + 1])
    nw, nh = int(round(cw * s)), int(round(ch * s))
    c = c.resize((nw, nh), Image.LANCZOS)
    cell = Image.new('RGB', (CW, CH), FLOORC)
    # the ground line is PINNED to GROUND using this cell's own shoe contact row
    anchor_cell = int(round((anchors[i - 1] - Y0) * s))
    py = GROUND - 1 - anchor_cell   # pagegate reads the composed grid 1 px lower
    cell.paste(c, ((CW - nw) // 2, py))
    # second pass: measure the shoe band exactly as pagegate does and correct the paste once,
    # then flood the residual halo (pixels within 12 of the floor, connected to the border) so
    # no background pixel is left more than 2 off the cell floor.
    for _ in range(2):
        a = np.array(cell).astype(np.int16)
        m = (np.abs(a - np.array(FLOORC)).max(axis=2) > 14)
        band = m[:, int(0.30 * CW):int(0.62 * CW)]
        rows = np.where(band.any(axis=1))[0]
        if not len(rows):
            break
        d = GROUND - 1 - int(rows.max())
        if d == 0:
            break
        py += d
        cell = Image.new('RGB', (CW, CH), FLOORC)
        cell.paste(c, ((CW - nw) // 2, py))
    for seed in ((0, 0), (CW - 1, 0), (0, CH - 1), (CW - 1, CH - 1)):
        ImageDraw.floodfill(cell, seed, FLOORC, thresh=25)
    p = '/tmp/_cf_cell%d.png' % i
    cell.save(p)
    cells.append(p)
    print('cell%d content %dx%d -> %dx%d at x=%d y=%d' % (i, cw, ch, nw, nh, (CW - nw) // 2, GROUND - nh))
print('scale %.4f  floor %d' % (s, FLOOR))
subprocess.run([sys.executable, 'scripts/compose3ar.py', cells[0], cells[1], cells[2], out], check=True)
r = subprocess.run([sys.executable, 'scripts/pagegate.py', out])
if r.returncode != 0:
    print('compose_fixed: the grid did not pass pagegate, fix it before sending')
    raise SystemExit(3)
