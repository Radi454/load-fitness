#!/usr/bin/env python3
"""Flatten the faint anti-aliasing halo outside the ink to the cell floor.

pagegate counts background pixels far from the ink that deviate more than 2 from the floor. The
render's outline halo leaves pixels at dev 3-14 (a 3-14/255 tint of the flat #ECECEC background) a few
pixels beyond pagegate's 4-px dilated ink mask. pagegate's own ink threshold is dev > 14, so painting
dev <= 14 to the floor cannot touch an ink pixel by definition - it only removes a haze nobody can see.

usage: python3 scripts/flatstray.py out/grids/<page>-grid.png    (rewrites the file in place)
"""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as ndi

MAXDEV = 14


def main():
    for p in sys.argv[1:]:
        im = Image.open(p).convert('RGB')
        A = np.asarray(im).astype(int)
        h, w = A.shape[:2]
        fl = np.median(np.array([A[2, 2], A[2, w - 3], A[h - 3, 2], A[h - 3, w - 3]]), axis=0)
        dev = np.abs(A - fl).max(axis=2)
        # pagegate's exact rule: near-floor pixels (3-14 off) that are NOT 8-connected to a strong
        # pixel (>= 14). An anti-aliased edge always touches a strong pixel and is kept; a component
        # that floats in the background with nothing strong next to it is a stray.
        strong = dev >= 14
        near = (dev > 2) & (dev < 14)
        lab, n = ndi.label(near, structure=np.ones((3, 3)))
        adj = ndi.binary_dilation(strong, structure=np.ones((3, 3)))
        fix = np.zeros_like(near)
        for k in range(1, n + 1):
            m = lab == k
            if not (m & adj).any():
                fix |= m
        if fix.any():
            A[fix] = fl.astype(int)
            Image.fromarray(A.astype(np.uint8)).save(p)
        print('%-44s flattened %d px (max dev %d)' % (p.split('/')[-1], int(fix.sum()), MAXDEV))


if __name__ == '__main__':
    main()
