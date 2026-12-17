"""clearcheck.py — the two clearance conditions main set at 09:38.

CHIN_CLEAR (bench-type pages): the bar's top edge must be at least 40 cell px BELOW the lowest
point of the chin in the key panel. Measured without needing a hand-marked chin row:
  hair  = the darkest blob in the top of the panel -> the head's x-window
  bar   = the first metal-grey band under the hair inside that window -> the bar's top edge
  chin  = the lowest skin row above the bar inside that window (the jaw)
  gap   = bar_top - chin, in cell px (scale = cell height / panel height)
If the bar is at the chin the gap collapses to ~0 and the check fails, which is the point.

GRIP_GAP (all panels): distance from the plate's face to the nearest skin column, in cell px.
The plates are found by eroding the dark mask so the thin outlines drop out and only the solid
disc survives.

usage: python3 clearcheck.py SRC x0,y0,x1,y1 [CUTX=n] [SCALE=s] [TAG=name] [CHIN=1]
"""
import sys
import numpy as np
from PIL import Image, ImageFilter

kw = dict(a.split('=', 1) for a in sys.argv[3:] if '=' in a)
src = sys.argv[1]
x0, y0, x1, y1 = [int(v) for v in sys.argv[2].split(',')]
CUTX = int(kw.get('CUTX', 0))
SCALE = float(kw.get('SCALE', 1.0))
TAG = kw.get('TAG', src.split('/')[-1])
A = np.array(Image.open(src).convert('RGB')).astype(int)[y0:y1, x0 + CUTX:x1 + CUTX]
H, W, _ = A.shape
R, G, B = A[:, :, 0], A[:, :, 1], A[:, :, 2]
mx, mn = A.max(axis=2), A.min(axis=2)
lum = A.mean(axis=2)
metal = (mx - mn < 50) & (lum > 100) & (lum < 215)
skin = (R > 185) & (G > 110) & (G < 215) & (B > 85) & (B < 190) & (R - B > 45)
dark = lum < 90

print('== %s  %dx%d  scale %.3f' % (TAG, W, H, SCALE))

# ---- hair -> head window
from scipy import ndimage as ndi
lab, n = ndi.label(dark)
best, bn = None, 0
for sl in ndi.find_objects(lab):
    if sl is None:
        continue
    hh = sl[0].stop - sl[0].start
    ww = sl[1].stop - sl[1].start
    if sl[0].start < H * 0.45 and hh > 25 and ww > 40 and hh * ww > bn:
        best, bn = sl, hh * ww
if best is None:
    print('HEAD  no hair blob found, chin not measured')
else:
    hy0, hy1, hx0, hx1 = best[0].start, best[0].stop, best[1].start, best[1].stop
    print('HEAD  hair x %d-%d  y %d-%d' % (hx0, hx1, hy0, hy1))
    wx0, wx1 = max(0, hx0 - 8), min(W, hx1 + 8)
    bar = None
    for yy in range(hy1, min(H, hy1 + int(H * 0.5))):
        if metal[yy, wx0:wx1].sum() >= 8:
            bar = yy
            break
    if bar is None:
        print('BAR   no metal band under the hair, chin not measured')
    else:
        rows = [yy for yy in range(hy1, bar) if skin[yy, wx0:wx1].sum() >= 6]
        if not rows:
            print('BAR   row %d  no skin above it, chin not measured' % bar)
        else:
            chin = max(rows)
            gap = (bar - chin) * SCALE
            print('CHIN  jaw row %d, bar top row %d -> gap %d src px = %.0f cell px   %s'
                  % (chin, bar, bar - chin, gap, 'OK' if gap >= 40 else 'FAIL (need 40)'))

# ---- plate face -> hand gap
solid = ndi.binary_erosion(dark, np.ones((13, 13)))
lab, n = ndi.label(solid)
best, bn = None, 0
for i, sl in enumerate(ndi.find_objects(lab), 1):
    if sl is None:
        continue
    hh = sl[0].stop - sl[0].start
    ww = sl[1].stop - sl[1].start
    if min(hh, ww) < 60:
        continue
    area = (lab[sl] == i).sum()
    if area > bn:
        best, bn = sl, area
if best is None:
    print('PLATE none found')
else:
    py0, py1, px0, px1 = best[0].start, best[0].stop, best[1].start, best[1].stop
    print('PLATE x %d-%d  y %d-%d' % (px0, px1, py0, py1))
    band = skin[py0:py1, :]
    cols = np.where(band.any(axis=0))[0]
    right = cols[cols > px1]
    left = cols[cols < px0]
    if right.size:
        print('GRIP  plate right edge -> hand %d src px = %.0f cell px   %s'
              % (right.min() - px1, (right.min() - px1) * SCALE,
                 'OK' if (right.min() - px1) * SCALE >= 30 else 'FAIL (need a hand width ~30)'))
    elif left.size:
        print('GRIP  hand is left of the plate: %d src px = %.0f cell px'
              % (px0 - left.max(), (px0 - left.max()) * SCALE))
    else:
        print('GRIP  no skin beside the plate')
