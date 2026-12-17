"""barmono.py — BAR_MONOTONIC (main 09:44).

Measures the TOOL's row at the grip column in each of the three cells (left to right:
النهاية | نقطة الحركة | البداية) and checks that the three rows form a monotone sequence with a
visible gap, i.e. the tool really travels from the start pose to the end pose and the middle
panel sits between them.

The tool row is the row carrying the longest run of bare-steel pixels inside the grip band
(35-65% of the cell width), above the 78% line so a bench frame or a machine base cannot win.
That is the bar shaft at the hands, which is what main asked for (a plate centroid is worthless
when the bar tilts).

usage: python3 barmono.py grid.png [grid.png ...]
       python3 barmono.py --dir out/grids
"""
import sys
import glob
import numpy as np
from PIL import Image


def tool_row(cell):
    A = np.array(cell.convert('RGB')).astype(int)
    H, W, _ = A.shape
    mx, mn = A.max(axis=2), A.min(axis=2)
    lum = A.mean(axis=2)
    metal = (mx - mn < 55) & (lum > 95) & (lum < 220)
    x0, x1 = int(0.35 * W), int(0.65 * W)
    ymax = int(0.78 * H)
    best, brow = 0, None
    for y in range(ymax):
        run = mr = 0
        for x in range(x0, x1):
            if metal[y, x]:
                run += 1
                if run > mr:
                    mr = run
            else:
                run = 0
        if mr > best:
            best, brow = mr, y
    return brow, best


def check(path):
    im = Image.open(path).convert('RGB')
    W, H = im.size
    cw = W // 3
    rows, runs = [], []
    for i in range(3):
        r, run = tool_row(im.crop((i * cw, 0, (i + 1) * cw, H)))
        rows.append(r)
        runs.append(run)
    name = path.split('/')[-1]
    if any(r is None for r in rows) or min(runs) < 25:
        print('%-42s tool row not measurable (runs %s) -> CHECK BY EYE' % (name, runs))
        return name, rows, 'UNMEASURED'
    end, key, start = rows
    up = end < key < start          # tool lowest in the start cell, highest in the end cell
    down = end > key > start
    gaps = (abs(key - end), abs(start - key))
    mono = up or down
    ok = mono and min(gaps) >= 15
    direction = 'start low -> end high' if up else ('start high -> end low' if down else 'NOT MONOTONE')
    print('%-42s rows end/key/start = %3d / %3d / %3d   gaps %3d,%3d   %-22s %s'
          % (name, end, key, start, gaps[0], gaps[1], direction, 'OK' if ok else 'FAIL'))
    return name, rows, ('OK' if ok else 'FAIL')


if __name__ == '__main__':
    args = [a for a in sys.argv[1:] if a != '--dir']
    if '--dir' in sys.argv:
        args = sorted(glob.glob('out/grids/*-grid.png'))
    for p in args:
        check(p)
