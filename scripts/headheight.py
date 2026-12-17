"""headheight.py — crown height above the ground line, per cell, no files touched (main 09:50).

The size proxy is the vertical distance from the ground line (row 405) to the top of the head.
The head is found as the solid dark hair blob that has skin right below it, so the bar, the
plates and the dumbbells (no skin under them) cannot win.

Prints, per page: the crown row and the head height in each of the three cells, the page median,
and for a given TARGET the scale each cell would need.
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

FLOOR = 236
GROUND = 405


def crown(cell):
    A = np.array(cell.convert('RGB')).astype(int)
    H, W, _ = A.shape
    R, G, B = A[:, :, 0], A[:, :, 1], A[:, :, 2]
    lum = A.mean(axis=2)
    skin = (R > 175) & (G > 100) & (G < 220) & (B > 70) & (B < 195) & (R - B > 40)
    dark = lum < 100
    solid = ndi.binary_erosion(dark, np.ones((5, 5)))
    lab, n = ndi.label(solid)
    best, btop = None, 10 ** 6
    for i, sl in enumerate(ndi.find_objects(lab), 1):
        if sl is None:
            continue
        y0, y1 = sl[0].start, sl[0].stop
        x0, x1 = sl[1].start, sl[1].stop
        hh, ww = y1 - y0, x1 - x0
        if hh < 10 or ww < 18 or ww > 160 or hh > 110:
            continue
        if y0 > H * 0.55:
            continue
        # skin right below this blob -> it is hair on a head
        lo, hi = min(H, y1 + 2), min(H, y1 + 14)
        if lo >= hi:
            continue
        if skin[lo:hi, max(0, x0 - 4):min(W, x1 + 4)].sum() < 40:
            continue
        if y0 < btop:
            best, btop = (x0, y0, x1, y1), y0
    return btop if best else None


pages = sys.argv[1:]
rows = []
for p in pages:
    im = Image.open(p).convert('RGB')
    W, H = im.size
    cw = W // 3
    cs = [crown(im.crop((i * cw, 0, (i + 1) * cw, H))) for i in range(3)]
    hs = [(GROUND - c) if c is not None else None for c in cs]
    vals = [h for h in hs if h]
    med = int(np.median(vals)) if vals else None
    rows.append((p.split('/')[-1], cs, hs, med))
    print('%-46s crown %s   height %s   page median %s'
          % (p.split('/')[-1], cs, hs, med))

print()
print('all page medians:', [r[3] for r in rows])
