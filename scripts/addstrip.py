#!/usr/bin/env python3
"""addstrip.py - 440 grid -> 517 delivery page, by pasting the library's OWN caption strip.

The strip is the three Arabic panel labels that every 517 page in this library carries: it is
byte-identical on all 95 of the original 517 pages, so it is copied from the approved library, never
re-drawn and never re-typed here.

usage: python3 scripts/addstrip.py out/grids/a-grid.png [more.png ...]
writes  out/masters-uncompressed/<name>-517.png  and prints size + md5 per file.
Exits 3 if a source is not exactly 1728x440, or the result is not 1728x517, or the grid pixels moved.
"""
import sys, os, hashlib
from PIL import Image
import numpy as np

STRIP = 'refs/strip-labels.png'
OUT = 'out/masters-uncompressed'
strip = Image.open(STRIP).convert('RGB')
assert strip.size == (1728, 77), strip.size
os.makedirs(OUT, exist_ok=True)
bad = 0
for src in sys.argv[1:]:
    im = Image.open(src).convert('RGB')
    if im.size != (1728, 440):
        print('%s: %s - not a 1728x440 grid, NOT padded' % (src, im.size)); bad += 1; continue
    page = Image.new('RGB', (1728, 517), (236, 236, 236))
    page.paste(im, (0, 0)); page.paste(strip, (0, 440))
    name = os.path.basename(src).replace('-grid.png', '') + '-517.png'
    dst = os.path.join(OUT, name)
    page.save(dst)
    chk = np.asarray(Image.open(dst).convert('RGB'))
    moved = int((np.asarray(im) != chk[:440]).sum())
    strip_ok = hashlib.md5(chk[440:].tobytes()).hexdigest() == hashlib.md5(np.asarray(strip).tobytes()).hexdigest()
    print('%-40s %s gridpx_changed=%d strip=%s md5=%s' % (
        name, chk.shape[:2], moved, 'same' if strip_ok else 'DIFFERENT', hashlib.md5(chk.tobytes()).hexdigest()))
    if moved or not strip_ok or chk.shape[:2] != (517, 1728):
        bad += 1
sys.exit(3 if bad else 0)
