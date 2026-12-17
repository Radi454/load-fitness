"""barrow3.py — main 09:41: the KEY reference is the BAR ROW at the grip column, not the plate
centroid (a plate centroid is meaningless when the bar is tilted).

For each of the three cells the bar row is the row carrying the longest horizontal run of
bare-steel pixels in the middle of the cell (the grip column band), so it reads the bar where
the hands hold it.

usage: python3 barrow3.py grid.png [page]
"""
import sys
import numpy as np
from PIL import Image, ImageDraw


def barrow(cell):
    A = np.array(cell).astype(int)
    H, W, _ = A.shape
    mx, mn = A.max(axis=2), A.min(axis=2)
    lum = A.mean(axis=2)
    metal = (mx - mn < 50) & (lum > 100) & (lum < 215)
    x0, x1 = int(0.40 * W), int(0.60 * W)
    best, br = 0, None
    for y in range(H):
        run = 0
        mr = 0
        for x in range(x0, x1):
            if metal[y, x]:
                run += 1
                if run > mr:
                    mr = run
            else:
                run = 0
        if mr > best:
            best, br = mr, y
    return br, best


grid = sys.argv[1]
page = sys.argv[2] if len(sys.argv) > 2 else ''
im = Image.open(grid).convert('RGB')
W, H = im.size
cw = W // 3
rows = []
for i in range(3):
    r, run = barrow(im.crop((i * cw, 0, (i + 1) * cw, H)))
    rows.append(r)
    print('panel %d  bar row %s  (longest run %d px)' % (i + 1, r, run))
if None in rows:
    print('bar row not found in every cell')
else:
    end, key, start = rows
    span = abs(end - start) or 1
    frac = (start - key) / span
    print('BARROW end=%d key=%d start=%d  travel=%d  -> key at %.0f%% of travel  %s'
          % (end, key, start, span, 100 * frac, 'OK' if 0.15 <= frac <= 0.85 else 'FAIL'))
    print('DEVIATION line: key point %d px from the end cell, %d px from the start cell'
          % (abs(key - end), abs(start - key)))

sheet = Image.new('RGB', (W, H + 48), (255, 255, 255))
sheet.paste(im, (0, 0))
d = ImageDraw.Draw(sheet)
d.text((10, H + 16), 'native %dx%d   PDF page %s' % (W, H, page), fill=(0, 0, 0))
out = grid.replace('-grid.png', '-native.png')
sheet.save(out)
print('review sheet ->', out, sheet.size)
