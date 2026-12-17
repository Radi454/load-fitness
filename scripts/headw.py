"""headw.py — head width per cell, for the final size normalisation (main 09:48).

The head is the solid dark hair blob in the top of the cell (the flat-top spans the whole skull),
so its width does not change with the arm pose the way a scale factor does. Prints the head width
and its top row per cell, plus the largest figure height each page can afford.
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

FLOOR = 236


def head(cell):
    A = np.array(cell.convert('RGB')).astype(int)
    H, W, _ = A.shape
    lum = A.mean(axis=2)
    dark = lum < 95
    solid = ndi.binary_erosion(dark, np.ones((5, 5)))
    lab, n = ndi.label(solid)
    best, bw = None, 0
    for i, sl in enumerate(ndi.find_objects(lab), 1):
        if sl is None:
            continue
        hh = sl[0].stop - sl[0].start
        ww = sl[1].stop - sl[1].start
        if sl[0].start > H * 0.45 or hh < 12 or ww < 20:
            continue
        if ww > bw:
            best, bw = sl, ww
    if best is None:
        return None, None
    return bw, best[0].start


for path in sys.argv[1:]:
    im = Image.open(path).convert('RGB')
    W, H = im.size
    cw = W // 3
    out = []
    for i in range(3):
        w, top = head(im.crop((i * cw, 0, (i + 1) * cw, H)))
        out.append((w, top))
    print('%-46s %s' % (path.split('/')[-1], '  '.join('%s@%s' % (w, t) for w, t in out)))
