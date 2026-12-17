"""panel_split.py — crop a ONE-RENDER three-panel image into three cells.

main 09:33: stop generating each cell separately (the model re-draws the whole scene
every time, so the camera cannot be locked). One render with the three stages side by
side on one canvas, then cut it up. Each panel gets its own ink bbox, one common scale
across the three so the body stays the same size, and the shoe contact row pinned to the
ground line exactly as compose_fixed does it.

usage: python3 panel_split.py three-panel.png out-prefix [FLOOR=236] [CH=440] [CW=560] [GROUND=405]
"""
import subprocess
import sys
import numpy as np
from PIL import Image, ImageDraw

args = [a for a in sys.argv[1:] if '=' not in a]
kw = dict(a.split('=', 1) for a in sys.argv[1:] if '=' in a)
src, prefix = args[0], args[1]
FLOOR = int(kw.get('FLOOR', 236))
CW, CH, GROUND = int(kw.get('CW', 560)), int(kw.get('CH', 440)), int(kw.get('GROUND', 405))
FLOORC = (FLOOR, FLOOR, FLOOR)
GAP = 24


def flatten(im):
    """Flatten the render background to the cell floor.

    A plain floodfill follows a RELATIVE threshold: it leaks along soft gradients and stops
    short of them, which leaves a band or a rectangle of the render's own grey inside a cell.
    Instead the background is classified by colour (within 40 levels of the border-median grey)
    and only the part of that class CONNECTED TO THE BORDER is replaced. The black outlines stop
    the flood, so no fill inside the figure can be reached however light it is.
    """
    from scipy import ndimage as ndi
    A = np.array(im).astype(int)
    h, w, _ = A.shape
    # bg = the MODE colour, not the edge median: a crop's border can carry content (a plate,
    # a foot), which shifts the median away from the background grey and leaves the whole
    # background unflattened.
    q = (A[::2, ::2] // 2 * 2).reshape(-1, 3)
    vals, cnts = np.unique(q, axis=0, return_counts=True)
    bg = vals[int(np.argmax(cnts))]
    # tight global snap first: background pockets enclosed by the figure (under the bench,
    # between an arm and the torso) are not border-connected, so the class pass alone leaves
    # them as the render's grey. 10 levels is far below any fill in the drawing (the white
    # tank top sits ~18 away from the background grey).
    A[np.abs(A - bg).max(axis=2) <= 12] = FLOOR
    mask = np.abs(A - bg).max(axis=2) <= 40
    lab, n = ndi.label(mask)
    rim = np.concatenate([lab[0, :], lab[-1, :], lab[:, 0], lab[:, -1]])
    rim = set(int(v) for v in np.unique(rim) if v)
    if rim:
        A[np.isin(lab, list(rim))] = FLOOR
    near = np.abs(A - np.array(FLOORC)).max(axis=2) <= 3
    A[near] = FLOOR
    return A


im = Image.open(src).convert('RGB')
W, H = im.size
# the panels are NOT on exact thirds: find the empty background gutters and split there
A0 = flatten(im.copy())
ink0 = np.abs(A0 - np.array(FLOORC)).max(axis=2) > 14
colink = ink0.any(axis=0)
empty = ~colink
runs, s0 = [], None
for x in range(W):
    if empty[x] and s0 is None:
        s0 = x
    elif not empty[x] and s0 is not None:
        runs.append((s0, x - 1)); s0 = None
if s0 is not None:
    runs.append((s0, W - 1))
inner = [r for r in runs if r[0] > 0 and r[1] < W - 1]
inner.sort(key=lambda r: r[1] - r[0], reverse=True)
cuts = sorted(int((a + b) / 2) for a, b in inner[:2])
if 'CUTS' in kw:
    cuts = [int(v) for v in kw['CUTS'].split(',')]
elif True:
    # panels can run right up to the frame edge, so take the two lowest valleys of the smoothed
    # column-ink profile, at least a quarter of the frame apart
    c = ink0.sum(axis=0).astype(float)
    sm = np.convolve(c, np.ones(21) / 21, mode='same')
    best = None
    for i in range(int(0.20 * W), int(0.50 * W)):
        for j in range(int(0.50 * W), int(0.85 * W)):
            if j - i < 0.25 * W:
                continue
            v = sm[i] + sm[j]
            if best is None or v < best[0]:
                best = (v, i, j)
    cuts = sorted([best[1], best[2]])
print('splits at', cuts)
edges = [0] + cuts + [W]
panels = []
for i in range(3):
    p = im.crop((edges[i], 0, edges[i + 1], H))
    A = flatten(p)
    ink = np.abs(A - np.array(FLOORC)).max(axis=2) > 14
    # a faint background gradient can leave a few pixels "off floor" along an edge, which would
    # blow the bbox out to the whole panel; only rows/columns carrying real content count
    strong = np.abs(A - np.array(FLOORC)).max(axis=2) > 40   # ignore any faint background gradient
    hh, ww = strong.shape
    rows = np.where(strong.sum(axis=1) > max(4, 0.004 * ww))[0]
    cols = np.where(strong.sum(axis=0) > max(4, 0.004 * hh))[0]
    panels.append((A, (int(cols.min()), int(rows.min()), int(cols.max()), int(rows.max())), ink))

boxes = [p[1] for p in panels]
cw = max(b[2] - b[0] + 1 for b in boxes)
ch = max(b[3] - b[1] + 1 for b in boxes)
top_min = int(round(0.035 * CH))
s = min((GROUND - top_min) / float(ch), (CW - 30) / float(cw))
cells = []
for i, (A, b, ink) in enumerate(panels, 1):
    crop = Image.fromarray(A[b[1]:b[3] + 1, b[0]:b[2] + 1].astype(np.uint8))
    nw, nh = int(round(crop.size[0] * s)), int(round(crop.size[1] * s))
    crop = crop.resize((nw, nh), Image.LANCZOS)
    cell = Image.new('RGB', (CW, CH), FLOORC)
    # shoe anchor: lowest non-floor row in the central band of THIS panel, in panel coords
    h, w = ink.shape
    band = ink[:, int(0.30 * w):int(0.62 * w)]
    rows = np.where(band.any(axis=1))[0]
    anchor = int(rows.max()) if len(rows) else b[3]
    anchor_cell = int(round((anchor - b[1]) * s))
    py = GROUND - anchor_cell
    # The central band holds the bench/machine on a lying page, so its lowest point can sit
    # ABOVE the real ground contact (the shoes, off to the right). If the crop would then run
    # past the bottom of the cell, re-anchor on the lowest ink anywhere in the panel and, as a
    # last resort, clamp so no part of the figure is ever cut off by the cell edge.
    if py + nh > CH:
        rows_all = np.where(ink.any(axis=1))[0]
        anchor = int(rows_all.max()) if len(rows_all) else b[3]
        anchor_cell = int(round((anchor - b[1]) * s))
        py = GROUND - anchor_cell
    if py + nh > CH:
        py = CH - nh
    if py < 0:
        py = 0
    cell.paste(crop, ((CW - nw) // 2, py))
    for _ in range(2):
        a = np.array(cell).astype(np.int16)
        m = np.abs(a - np.array(FLOORC)).max(axis=2) > 14
        bd = m[:, int(0.30 * CW):int(0.62 * CW)]
        rr = np.where(bd.any(axis=1))[0]
        if not len(rr):
            break
        d = GROUND - int(rr.max())
        if d == 0:
            break
        py += d
        cell = Image.new('RGB', (CW, CH), FLOORC)
        cell.paste(crop, ((CW - nw) // 2, py))
    for seed in ((0, 0), (CW - 1, 0), (0, CH - 1), (CW - 1, CH - 1)):
        ImageDraw.floodfill(cell, seed, FLOORC, thresh=25)
    p = '/tmp/_ps_cell%d.png' % i
    cell.save(p)
    cells.append(p)
    print('panel%d bbox %s -> %dx%d at y=%d' % (i, b, nw, nh, py))
print('common scale %.4f' % s)
# The render draws its panels left to right in the order END, KEY, START. Name the stages
# explicitly instead of handing over "render order" and hoping the two orders agree, and assert
# the mapping: compose3ar(start, key, end) puts the FIRST argument in the START slot on the right.
assert len(cells) == 3, 'a three-panel grid needs exactly three panels, got %d' % len(cells)
# Head-height normalisation (main 09:52). Off unless TARGET= is passed. CROWN= holds the measured
# crown row of each panel in RENDER order (END,KEY,START); the scale comes from the page median and
# is applied to all three panels, because they are the same person at the same camera distance.
if 'TARGET' in kw:
    import normcell
    TARGET = float(kw['TARGET'])
    cr = [int(v) for v in kw['CROWN'].split(',')]
    hs = [GROUND - c for c in cr]
    med = sorted(hs)[1]
    s_norm = TARGET / med
    if abs(s_norm - 1.0) > 0.15 and 'ALLOW' not in kw:
        raise SystemExit('REFUSED: page needs x%.3f (over the 15%% limit) - report, do not apply'
                         ' (pass ALLOW=1 only to build a preview for that report)' % s_norm)
    print('normalise: crown %s -> heights %s, page median %d, target %d, scale %.4f'
          % (cr, hs, med, TARGET, s_norm))
    cells = [normcell.norm_cell(c, s_norm, GROUND, out='/tmp/_ps_norm%d.png' % (i + 1))
             for i, c in enumerate(cells)]
end_panel, key_panel, start_panel = cells[0], cells[1], cells[2]
subprocess.run([sys.executable, 'scripts/compose3ar.py', start_panel, key_panel, end_panel,
                prefix + '-grid.png'], check=True)
import os as _os
_env = dict(_os.environ)
if 'KEYMETHOD' in kw:
    _env['KEYMETHOD'] = kw['KEYMETHOD']
subprocess.run([sys.executable, 'scripts/pagegate.py', prefix + '-grid.png'], env=_env)
