import json
import os
from PIL import Image, ImageDraw

gal = json.load(open('log/gallery.json'))
want = ['bench-press', 't-bar-row', 'triceps-pushdown', 'cable-curl', 'arnold-press',
        'dumbbell-shoulder-press', 'lying-triceps-press', 'overhead-triceps-extension',
        'barbell-shoulder-press']
rows = []
for w in want:
    p = None
    for e in gal:
        if e['id'] == w:
            p = 'out/grids/' + os.path.basename(e['path'])
            break
    if p is None:
        p = 'out/grids/gb-%s-grid.png' % w
    ok = os.path.exists(p)
    im = Image.open(p) if ok else None
    rows.append((w, p, im))
    print(w, p, ok, im.size if ok else '')
W = 900
tiles = []
for w, p, im in rows:
    if im is None:
        continue
    k = W / im.width
    tiles.append((w, im.resize((W, int(im.height * k)), Image.LANCZOS)))
H = sum(t.height + 22 for _, t in tiles)
sheet = Image.new('RGB', (W, H), (255, 255, 255))
d = ImageDraw.Draw(sheet)
y = 0
for w, t in tiles:
    d.text((4, y + 4), w, fill=(0, 0, 0))
    y += 22
    sheet.paste(t, (0, y))
    y += t.height
sheet.save('/downloads/audit-contact.png')
print('sheet', sheet.size)
