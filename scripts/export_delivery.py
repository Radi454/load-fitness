#!/usr/bin/env python3
"""export_delivery.py - approved masters -> media-path delivery files + MANIFEST.

The contract (main 17 Dec 06:40, from the media path):
  1728x517, PNG 8-bit RGB, colour type 2, no alpha; three 576 px slots, order left to right
  END | KEY POINT | START; at least 8 px of clear background from the cuts at x=576 and x=1152;
  nothing below y=439; flat #ECECEC; the caption strip (rows 440-516) byte-identical,
  sha256 prefix a57c2eb13407; named <app-id>-v<N>.png with the app id from exercises.ts.

Size: the GRID area only is quantised (pngquant --quality=80-95) and written back as truecolour RGB;
the caption strip is pasted from the master untouched, so it still hashes a57c2eb13407. pngquant's own
palette output (colour type 3, ~83 KB) is NOT shippable under this contract - it breaks both the RGB
rule and the strip hash. The strip-safe truecolour encode lands at about 33% under the master.
Every hash in the MANIFEST is taken from the finished file, after the encode.
"""
import csv, hashlib, os, re, subprocess, sys
import numpy as np
from PIL import Image

BG = (236, 236, 236)
STRIP_SHA = 'a57c2eb13407'
SRC = 'out/masters-uncompressed'
OUT = 'out/delivery'
APP = '/downloads/load-fitness/source/src/data/exercises.ts'
CUTS = (576, 1152)


def app_ids():
    s = open(APP, encoding='utf-8').read()
    return set(re.findall(r"id: '([a-z0-9-]+)'", s))


def ihdr(path):
    b = open(path, 'rb').read(33)
    return b[24], b[25]


def build(src, dst):
    im = Image.open(src).convert('RGB')
    grid, strip = im.crop((0, 0, 1728, 440)), im.crop((0, 440, 1728, 517))
    grid.save('/tmp/_ex_grid.png')
    subprocess.run(['pngquant', '--quality=80-95', '--speed', '1', '--force',
                    '--output', '/tmp/_ex_grid_q.png', '/tmp/_ex_grid.png'], capture_output=True)
    page = Image.new('RGB', (1728, 517), BG)
    page.paste(Image.open('/tmp/_ex_grid_q.png').convert('RGB'), (0, 0))
    page.paste(strip, (0, 440))
    page.save('/tmp/_ex_page.png')
    subprocess.run(['convert', '/tmp/_ex_page.png', '-strip', '-define', 'png:compression-level=9',
                    '-define', 'png:compression-filter=1', dst], capture_output=True)


def check(path, src):
    bad = []
    im = Image.open(path)
    if im.size != (1728, 517):
        bad.append('size %s' % (im.size,))
    if im.mode != 'RGB':
        bad.append('mode %s' % im.mode)
    d, c = ihdr(path)
    if d != 8 or c != 2:
        bad.append('IHDR bit depth %d colour type %d (need 8 / 2)' % (d, c))
    A = np.asarray(im.convert('RGB'))
    Ai = A.astype(int)
    ink = np.abs(Ai[:440] - np.array(BG)).sum(2) > 18
    rows = np.where(ink.any(1))[0]
    deepest = int(rows.max()) if len(rows) else -1
    if deepest < 0:
        bad.append('empty grid')
    elif deepest >= 430:
        bad.append('content reaches row %d (need to end by 425)' % deepest)
    for x in CUTS:
        if ink[:, max(0, x - 8):x + 8].any():
            bad.append('ink within 8 px of the cut at x=%d' % x)
    for yy, xx in ((0, 0), (0, 1727), (439, 0), (439, 1727)):
        if tuple(A[yy, xx]) != BG:
            bad.append('corner %d,%d is %s' % (yy, xx, tuple(A[yy, xx])))
    if hashlib.sha256(A[440:517].tobytes()).hexdigest()[:12] != STRIP_SHA:
        bad.append('caption strip does not match %s' % STRIP_SHA)
    m = np.asarray(Image.open(src).convert('RGB'))[440:517]
    if not (m == A[440:517]).all():
        bad.append('caption strip changed against the master')
    return bad, deepest


def main():
    ids = app_ids()
    rows = []
    for ln in open('log/APPROVED.md'):
        if ln.startswith('| ') and ln.split('|')[1].strip().isdigit():
            c = [x.strip() for x in ln.split('|')]
            rows.append((int(c[1]), c[2], c[3], os.path.basename(c[4])))
    out, fails = [], 0
    for n, ex, line, old in rows:
        v = re.search(r'-v(\d+)', old)
        ver = 'v' + v.group(1) if v else 'v1'
        if ex not in ids:
            print('%-26s app id NOT FOUND in exercises.ts' % ex); fails += 1; continue
        src = os.path.join(SRC, old)
        # 17 Dec 07:01: the ledger's grid column names the grid or the delivery file, while the masters on
        # disk carry addstrip.py's -517 suffix. Try the master names before calling a row unbuildable - a
        # missing master is a real failure, a suffix is not.
        if not os.path.exists(src):
            for cand in (old[:-4] + '-517.png', old.replace('-grid.png', '-517.png')):
                alt = os.path.join(SRC, cand)
                if os.path.exists(alt):
                    src = alt
                    break
        dst = os.path.join(OUT, '%s-%s.png' % (ex, ver))
        if not os.path.exists(src):
            print('%-26s master missing %s' % (ex, src)); fails += 1; continue
        build(src, dst)
        bad, deepest = check(dst, src)
        b = open(dst, 'rb').read()
        out.append(dict(n=n, ex=ex, ver=ver, line=line, file=os.path.basename(dst),
                        md5=hashlib.md5(b).hexdigest(), bytes=len(b), deepest=deepest, bad='; '.join(bad)))
        if bad:
            fails += 1
            print('%-26s FAIL  %s' % (os.path.basename(dst), '; '.join(bad)))
        else:
            print('%-26s OK  %7d B  deepest ink %d' % (os.path.basename(dst), len(b), deepest))
    with open(os.path.join(OUT, 'MANIFEST.csv'), 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['file', 'app_id', 'status', 'md5', 'csv_row', 'bytes', 'deepest_ink_row', 'contract'])
        for r in out:
            w.writerow([r['file'], r['ex'], 'approved', r['md5'], r['line'], r['bytes'], r['deepest'],
                        'PASS' if not r['bad'] else r['bad']])
    L = ['# MANIFEST - exercise grid batch 1', '',
         'Contract (media path, via main 17 Dec 06:40): 1728x517 PNG 8-bit RGB colour type 2, no alpha;',
         'three 576 px slots, order left to right END | KEY POINT | START; >=8 px clear from the cuts at',
         'x=576 and x=1152; nothing below y=439; flat #ECECEC; caption strip rows 440-516 sha256',
         'a57c2eb13407; named <app-id>-v<N>.png with the app id from source/src/data/exercises.ts.', '',
         'The grid area is quantised (pngquant --quality=80-95) and written back as truecolour RGB; the',
         'caption strip is pasted from the master untouched. Every md5 below is of the finished file,',
         'taken after the encode.','',
         '| file | app id | status | md5 | csv row | bytes | deepest ink row | contract |',
         '|---|---|---|---|---|---|---|---|']
    for r in out:
        L.append('| %s | %s | approved | `%s` | %s | %d | %d | %s |' % (
            r['file'], r['ex'], r['md5'], r['line'], r['bytes'], r['deepest'],
            'PASS' if not r['bad'] else r['bad']))
    tot = sum(r['bytes'] for r in out)
    L += ['', 'Total %d files, %.1f MB.' % (len(out), tot / 1e6)]
    open(os.path.join(OUT, 'MANIFEST.md'), 'w').write('\n'.join(L) + '\n')
    print('\n%d files, %.1f MB, %d contract failures' % (len(out), tot / 1e6, fails))
    sys.exit(3 if fails else 0)


main()
