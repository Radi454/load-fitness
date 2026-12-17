#!/usr/bin/env python3
"""The two corrections main asked for at 17 Dec 06:56, regenerated from the source.

calf-press: the range did not read (about 20 deg on the finished page). Bigger numbers in the line and a closer
camera. The camera is closer but the whole figure stays in frame on purpose: a leg-only crop would lose the head, and
then the face strip (main's approval protocol) and the size gate could not cover the page at all.

zottman-curl: main's correction - the middle panel is the TOP OF THE CURL WITH THE PALMS DOWN (pronated), not a
mid-rotation. The Zottman goes up palms up, turns over at the top, comes down palms down. So the panels are bottom
(palms up) / top (palms down) / bottom (palms up) and the page is back to E=S; the palms-down lowering is simply not
drawn, which main accepted.

Run: python3 scripts/fix2_edits.py
"""
import os
import re
import subprocess
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from next12_edits import EDITS  # the shared hand edits, so these two stay reproducible

OUT = 'prompts/p4'
IDS = ['calf-press', 'zottman-curl']

V2 = {
    'calf-press': [
        ("Pure side view in profile, the rails, the foot edge and the whole leg visible, whole body in frame, and the "
         "camera does not move between panels.",
         "Pure side view in profile, the camera CLOSER than on a full-body page: the whole figure still in frame from "
         "his head to his shoes, but the lower leg, the ankle and the platform edge are large in the lower half of the "
         "panel so the ankle angle is unmistakable, and the camera does not move between panels."),
        ("Panel 1: Start position. dorsiflexion 10–20°,",
         "Panel 1: Start position. dorsiflexion 35–40°, the foot pulled up hard toward the shin so the ankle angle is "
         "wide open and the heel is pressed down low,"),
        ("Panel 2: Far end of the movement (the turnaround). plantar flexion 15–30°, ONLY the ankle changes: the heel is "
         "lifted high above the platform edge on the ball of the foot while the knee stays straight and the leg stays in "
         "profile,",
         "Panel 2: Far end of the movement (the turnaround). plantar flexion 55–60°, ONLY the ankle changes and the change "
         "is LARGE: the heel is lifted far above the platform edge, the foot points steeply down with the toe as the only "
         "contact, the back of the calf fully shortened, while the knee stays straight and the leg stays in profile,"),
        ("Panel 3: Back at the start position, the loop completed. the same as panel 1: dorsiflexion 10–20°,",
         "Panel 3: Back at the start position, the loop completed. the same as panel 1: dorsiflexion 35–40°, the foot "
         "pulled up hard toward the shin and the heel pressed down low,"),
    ],
    'zottman-curl': [
        ("At the top the rotation is half done: the top of the curl, elbows 40-65 degrees, the dumbbells at shoulder "
         "height, the wrists mid-rotation so the palms face INWARD (a half turn, half way from up to down)",
         "TOP OF THE CURL WITH THE PALMS TURNED DOWN: elbows 40-65 degrees, the dumbbells at shoulder height, both wrists "
         "fully rotated so the PALMS FACE DOWN toward the floor and the knuckles face forward, the dumbbell handles "
         "horizontal"),
        ("Panel 3: Near the bottom the wrists rotate back from pronated to supinated, elbows 160-175 degrees, palms "
         "turning up again. THIS PANEL IS NOT THE SAME AS THE FIRST: the wrists are caught mid-rotation with the palms "
         "turning from down to up, which is the one thing that differs from panel 1.",
         "Panel 3: Back at the start position, the loop completed. the same as panel 1: elbows 160-175 degrees, arms almost "
         "straight at his sides with the PALMS FACING UP (supinated) again."),
    ],
}


def main():
    subprocess.run([sys.executable, 'scripts/mkprompt.py'] + IDS, check=True,
                   env=dict(os.environ, OUTDIR=OUT))
    bad = 0
    for pid in IDS:
        p = os.path.join(OUT, '%s.txt' % pid)
        s = open(p).read()
        for a, b in EDITS[pid] + V2[pid]:
            if a not in s:
                print('MISS %-14s %s' % (pid, a[:70]))
                bad += 1
                continue
            s = s.replace(a, b, 1)
        open(p, 'w').write(s)
    print('done, %d misses' % bad)
    for pid in IDS:
        s = re.sub(r'\s+', ' ', open(os.path.join(OUT, '%s.txt' % pid)).read())
        m = re.search(r'Panel 2:\s*(.*?)(?=\sPanel 3:)', s)
        print('\n%s P2: %s' % (pid, m.group(1)[:420]))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
