"""Stack approved page grids at native pixel scale with head/face measurements.
No resampling anywhere: every grid is pasted 1:1."""
import sys, json
import numpy as np
from PIL import Image, ImageDraw, ImageFont
import headheight2

PAGES = [
    ('p6',  'barbell-shoulder-press', 'out/grids/gb-barbell-shoulder-press-row-v1-grid.png'),
    ('p11', 'preacher-curl',          'out/grids/gb-preacher-curl-row-v1-grid.png'),
    ('p12', 'hammer-curl',            'out/grids/gb-hammer-curl-row-v1-grid.png'),
    ('p13', 'incline-curl',           'out/grids/gb-incline-curl-row-v1-grid.png'),
    ('p14', 'dumbbell-curl',          'out/grids/gb-dumbbell-curl-row-v3-grid.png'),
    ('p15', 'barbell-curl',           'out/grids/gb-barbell-curl-row-v1-grid.png'),
    ('p16', 'upright-row',            'out/grids/gb-upright-row-v1-grid.png'),
]
GROUND = 405
LAB = 30
try:
    FONT = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 16)
except Exception:
    FONT = ImageFont.load_default()

def measure(path):
    im = Image.open(path).convert('RGB')
    W, H = im.size
    w3 = W // 3
    rows = []
    for i in range(3):
        cell = im.crop((i * w3, 0, (i + 1) * w3, H))
        c = headheight2.analyse(cell)
        if not c:
            rows.append(None); continue
        y0, x0, _, x1, y1, w, h, eyes, top = c[0]
        rows.append(dict(head=int(y1 - y0), face=int(w), hairtop=int(y0),
                         man=int(GROUND - y0), manpct=round(100.0 * (GROUND - y0) / H, 1)))
    return im, rows

tiles = []
for pg, tag, path in PAGES:
    im, rows = measure(path)
    tiles.append((pg, tag, im, rows))

W = max(t[2].size[0] for t in tiles)
H = max(t[2].size[1] for t in tiles)
HEAD = 26
sheet = Image.new('RGB', (W, HEAD + (H + LAB) * len(tiles) + 8), (255, 255, 255))
d = ImageDraw.Draw(sheet)
d.text((10, 5), 'All seven pages pasted at 1:1 native pixels, no resampling.  head = hair top to chin px   face = cheek width px   man = hair top to ground line, and as % of the 517 px frame', fill=(0, 0, 0), font=FONT)
summary = {}
y = HEAD
for pg, tag, im, rows in tiles:
    parts = []
    for i, r in enumerate(rows):
        slot = ['END', 'KEY', 'START'][i]
        if r is None:
            parts.append('%s: not measured' % slot)
        else:
            parts.append('%s head %dpx face %dpx man %dpx (%.1f%%)' % (slot, r['head'], r['face'], r['man'], r['manpct']))
    line = 'PDF %s  %s  |  ' % (pg, tag) + '   |   '.join(parts)
    f = FONT
    while d.textlength(line, font=f) > W - 20 and f.size > 10:
        f = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', f.size - 1)
    d.text((10, y + 4), line, fill=(0, 0, 0), font=f)
    sheet.paste(im, (0, y + LAB))
    summary[pg] = dict(tag=tag, panels=rows)
    y += H + LAB

sheet.save('out/rev/compare-sizes-native.png')
json.dump(summary, open('out/rev/compare-sizes.json', 'w'), indent=1)
print('sheet', sheet.size)
for pg, tag, im, rows in tiles:
    print(pg, tag, [(r['head'], r['face'], r['manpct']) if r else None for r in rows])
