"""Reverse the left-to-right order of the three panels in a three-panel render.
Pure thirds paste, no resampling. Use when the prompt described the panels
START|KEY|END but the composer expects END|KEY|START."""
import sys
from PIL import Image
src, dst = sys.argv[1], sys.argv[2]
im = Image.open(src).convert('RGB')
W, H = im.size
w3 = W // 3
out = Image.new('RGB', (W, H), (255, 255, 255))
for i in range(3):
    out.paste(im.crop((i * w3, 0, (i + 1) * w3, H)), ((2 - i) * w3, 0))
out.save(dst)
print('swapped', src, '->', dst, im.size)
