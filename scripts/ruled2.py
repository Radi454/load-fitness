from PIL import Image, ImageDraw

JOBS = [('out/grids/gb-lying-triceps-press-row-v3-grid.png', 'lyingtri p07'),
        ('out/grids/gb-triceps-pushdown-row-v2-grid.png', 'pushdown p09')]
tiles = []
for g, tag in JOBS:
    im = Image.open(g).convert('RGB')
    W, H = im.size
    c = im.copy()
    d = ImageDraw.Draw(c)
    for y in range(0, H, 20):
        d.line([(0, y), (W, y)], fill=(255, 0, 0), width=1)
        d.text((2, y + 1), str(y), fill=(255, 0, 0))
    for x in (576, 1152):
        d.line([(x, 0), (x, H)], fill=(0, 90, 255), width=2)
    tiles.append((tag, c))
H = sum(t.height + 20 for _, t in tiles)
W = max(t.width for _, t in tiles)
sheet = Image.new('RGB', (W, H), (255, 255, 255))
d = ImageDraw.Draw(sheet)
y = 0
for tag, t in tiles:
    d.text((4, y + 4), tag, fill=(0, 0, 0))
    y += 20
    sheet.paste(t, (0, y))
    y += t.height
sheet.save('/downloads/ruled-p07-p09.png')
print(sheet.size)
