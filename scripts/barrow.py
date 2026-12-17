"""barrow.py — bar-height metric for barbell pages.

The dark-blob centroid in pagegate is dominated by the static machine on a bench
page, so the bar position is measured directly: the two large black plates are
found as big dark blobs, their centroid y is the bar height, and the bar row at
the torso is the line between them.

usage: python3 barrow.py img1.png img2.png ...
"""
import sys
import numpy as np
from PIL import Image

try:
    from scipy import ndimage
except ImportError:
    ndimage = None


def plates(path):
    A = np.array(Image.open(path).convert('RGB')).astype(int)
    dark = A.mean(axis=2) < 75
    if ndimage is None:
        raise SystemExit('needs scipy')
    lab, n = ndimage.label(dark)
    out = []
    for i in range(1, n + 1):
        m = lab == i
        a = int(m.sum())
        if a < 4000:
            continue
        ys, xs = np.where(m)
        out.append((a, float(ys.mean()), float(xs.mean())))
    out.sort(reverse=True)
    return out[:4]


for p in sys.argv[1:]:
    ps = plates(p)
    print('== %s' % p.split('/')[-1])
    for a, cy, cx in ps:
        print('   blob area=%6d  cy=%7.1f  cx=%7.1f' % (a, cy, cx))
    if len(ps) >= 2:
        top = sorted(ps[:2], key=lambda t: t[2])
        (a1, y1, x1), (a2, y2, x2) = top[0], top[1]
        # bar row at the horizontal midpoint between the two plates
        xm = 0.5 * (x1 + x2)
        ym = 0.5 * (y1 + y2)
        print('   plate_centres x=%.0f,%.0f -> bar row at x=%.0f = %.1f (mean cy %.1f)'
              % (x1, x2, xm, ym, ym))
