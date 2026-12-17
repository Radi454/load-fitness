import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

FLOOR = 236
JOBS = [('out/grids/gb-triceps-pushdown-row-v2-grid.png', '09', 'pushdown'),
        ('out/grids/gb-lying-triceps-press-row-v3-grid.png', '07', 'lyingtri')]
for g, pg, tag in JOBS:
    A = np.array(Image.open(g).convert('RGB')).astype(int)
    H, W, _ = A.shape
    src = '/downloads/%s-three-panel-v1.png' % tag
    B = np.array(Image.open(src).convert('RGB')).astype(int)
    q = (B[::2, ::2] // 2 * 2).reshape(-1, 3)
    v, c = np.unique(q, axis=0, return_counts=True)
    rbg = v[int(np.argmax(c))]
    ink = np.abs(A - FLOOR).max(axis=2) > 40
    inkd = ndi.binary_dilation(ink, iterations=6)
    leftover = (np.abs(A - rbg).max(axis=2) <= 6) & ~inkd
    print(tag, 'render bg', rbg, 'leftover per cell',
          [int(leftover[:, i * 576:(i + 1) * 576].sum()) for i in range(3)],
          'corners', [tuple(A[4, 4]), tuple(A[-5, -5])])
    s = Image.new('RGB', (W, H + 48), (255, 255, 255))
    s.paste(Image.open(g).convert('RGB'), (0, 0))
    ImageDraw.Draw(s).text((10, H + 16), 'PDF page %s  native %dx%d  %s' % (pg, W, H, tag), fill=(0, 0, 0))
    s.save('out/rev/p%s-native.png' % pg)
print('sheets built')
