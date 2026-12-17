"""padcheck.py — main's +/-10 px test for the preacher master and its edits.

usage: python3 scripts/padcheck.py render.png [render.png ...]

Measures, per side:
  armpit = the topmost row where the skin is a wide run inside the pad's x-range
  elbow  = the bottommost skin row inside the pad's x-range above the bar
  pad top edge and pad lower-front edge at the SAME x as the armpit / elbow
and prints the two deltas, failing above 10 px.
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi


def measure(path, tol=10):
    A = np.array(Image.open(path).convert('RGB')).astype(int)
    R, G, B = A[:, :, 0], A[:, :, 1], A[:, :, 2]
    bg = A[2, 2]
    ink = np.abs(A - bg).max(axis=2) > 14
    skin = (R > 195) & (G > 135) & (G < 220) & (B > 100) & (B < 200) & (R > B + 35)
    # the pad: dark neutral grey slab, biggest such component
    grey = (np.abs(R - G) < 22) & (np.abs(G - B) < 22) & (R > 25) & (R < 120)
    lab, n = ndi.label(grey)
    best = None
    for k, sl in enumerate(ndi.find_objects(lab)):
        if sl is None:
            continue
        h = sl[0].stop - sl[0].start
        w = sl[1].stop - sl[1].start
        area = int((lab[sl] == k + 1).sum())
        if w > 150 and h > 50 and area > 0.35 * h * w and (best is None or area > best[0]):
            best = (area, k + 1, sl)
    if best is None:
        print('%s: pad not found' % path.split('/')[-1])
        return None
    _, kk, sl = best
    pad = lab == kk
    py0, py1 = sl[0].start, sl[0].stop - 1
    px0, px1 = sl[1].start, sl[1].stop - 1
    mid = (px0 + px1) // 2
    out = {'pad': (py0, py1, px0, px1)}
    ok = True
    for tag, x0, x1 in (('L', px0, mid), ('R', mid, px1)):
        sub = skin[:, x0:x1]
        wide = [y for y in range(sub.shape[0]) if sub[y].sum() > 25]
        if not wide:
            print('%s %s: no wide skin run inside the pad x-range' % (path.split('/')[-1], tag))
            ok = False
            continue
        armpit = min(wide)
        elbow = max(wide)
        # the pad's own edges at the x of the armpit / elbow
        cols = np.where(pad[armpit, x0:x1])[0]
        pad_top_here = None
        for xx in range(x0, x1):
            cc = np.where(pad[:, xx])[0]
            if len(cc):
                pad_top_here = cc.min()
                break
        d_top = armpit - pad_top_here if pad_top_here is not None else None
        d_bot = elbow - py1
        print('%s %s armpit=%d pad_top=%s d=%s | elbow=%d pad_bottom=%d d=%+d'
              % (path.split('/')[-1], tag, armpit, pad_top_here,
                 ('%+d' % d_top) if d_top is not None else 'n/a', elbow, py1, d_bot))
        out[tag] = (armpit, elbow, pad_top_here, py0, py1)
        if d_top is None or abs(d_top) > tol or abs(d_bot) > tol:
            ok = False
    print('%s pad bbox y=%d..%d x=%d..%d -> %s'
          % (path.split('/')[-1], py0, py1, px0, px1, 'OK' if ok else 'FAIL'))
    return ok


if __name__ == '__main__':
    res = [measure(p) for p in sys.argv[1:]]
    if not all(res):
        raise SystemExit(3)
