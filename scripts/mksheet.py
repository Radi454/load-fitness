from PIL import Image, ImageDraw

JOBS = [('out/grids/gb-arnold-press-row-v2-grid.png', 'arnold', '04', '/downloads/arnold-three-panel-v1.png'),
        ('out/grids/gb-dumbbell-shoulder-press-row-v2-grid.png', 'dbpress', '05',
         '/downloads/dbpress-three-panel-v1.png')]
for g, tag, pg, src in JOBS:
    im = Image.open(g).convert('RGB')
    W, H = im.size
    s = Image.new('RGB', (W, H + 48), (255, 255, 255))
    s.paste(im, (0, 0))
    ImageDraw.Draw(s).text((10, H + 16), 'PDF page %s  native %dx%d  %s' % (pg, W, H, tag), fill=(0, 0, 0))
    s.save('out/rev/p%s-native.png' % pg)
    print(g, im.size, '| source', Image.open(src).size)
