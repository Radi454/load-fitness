from PIL import Image, ImageDraw

g = 'out/grids/gb-overhead-triceps-extension-row-v3-grid.png'
im = Image.open(g).convert('RGB')
W, H = im.size
s = Image.new('RGB', (W, H + 48), (255, 255, 255))
s.paste(im, (0, 0))
ImageDraw.Draw(s).text((10, H + 16), 'PDF page 08  native %dx%d  ohtri v3' % (W, H), fill=(0, 0, 0))
s.save('out/rev/p08-native.png')

c = im.copy()
d = ImageDraw.Draw(c)
for y in range(0, H, 20):
    d.line([(0, y), (W, y)], fill=(255, 0, 0), width=1)
    d.text((2, y + 1), str(y), fill=(255, 0, 0))
for x in (576, 1152):
    d.line([(x, 0), (x, H)], fill=(0, 90, 255), width=2)
c.save('/downloads/ohtri-ruled.png')
print('ok', im.size)
