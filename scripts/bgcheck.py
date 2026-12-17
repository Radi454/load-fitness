"""bgcheck.py — the automatic background gate main asked for (01:16).

usage: python3 bgcheck.py cell.png [cell.png ...]
       [--floor 236] [--tol 2] [--std 1.0]

The cell floor is the colour of the four corners (they are always background).
Every pixel that the ink mask calls background must be within --tol of the floor,
and the standard deviation inside an empty background window must be below --std.
Exit 3 when a cell fails, so a page cannot be composed and sent with a seam.
"""
import sys
import numpy as np
from PIL import Image


def check(path, floor=None, tol=2, std_max=1.0, pad=6):
    A = np.array(Image.open(path).convert('RGB')).astype(np.int16)
    h, w = A.shape[:2]
    corners = [A[2, 2], A[2, w - 3], A[h - 3, 2], A[h - 3, w - 3]]
    if floor is None:
        floor = np.median(np.array(corners), axis=0)
    else:
        floor = np.array([floor] * 3)
    # ink = anything that clearly differs from the floor
    ink = np.abs(A - floor).max(axis=2) > 14
    # background = not ink; every such pixel must sit within tol of the floor
    bgdev = np.abs(A - floor).max(axis=2)
    bad = (~ink) & (bgdev > tol)
    # an empty window: the top-left corner block, which no figure ever reaches
    win = A[4:4 + 40, 4:4 + 40].reshape(-1, 3)
    win_std = float(win.std())
    ok = (bad.sum() == 0) and (win_std < std_max)
    print('%-34s floor=%s bg_pixels_off_by_more_than_%d=%d  corner_std=%.3f  %s'
          % (path.split('/')[-1], [int(v) for v in floor], tol, int(bad.sum()),
             win_std, 'OK' if ok else 'FAIL'))
    return ok


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    kw = dict(a.split('=', 1) for a in sys.argv[1:] if a.startswith('--'))
    floor = float(kw['--floor']) if '--floor' in kw else None
    tol = float(kw.get('--tol', 2))
    std_max = float(kw.get('--std', 1.0))
    ok = all([check(p, floor, tol, std_max) for p in args])
    if not ok:
        print('REJECT: background gate failed — do not compose or send this page')
        raise SystemExit(3)


if __name__ == '__main__':
    main()
