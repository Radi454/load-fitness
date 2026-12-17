#!/usr/bin/env python3
"""The hand edits for the next 12 pages, applied on top of scripts/mkprompt.py's output.

Run after:  OUTDIR=prompts/p3 python3 scripts/mkprompt.py <the 12 ids>
Then:       python3 scripts/next12_edits.py

Every edit is here rather than typed into a file so the set can be regenerated after any change to the
template (main 17 Dec 06:53: fix the generator, do not hand-patch the 12).

Each entry: id -> list of (old, new) exact replacements, all asserted.
"""
import os
import sys

D = 'prompts/p3'

CAM_34 = ('; his near shoulder is nearer the camera than the far one and this is NOT a front view.')

EDITS = {
    'rope-pushdown': [
        ("Front ¾ shows rope split and connection, whole body in frame.",
         "Side ¾ from the front-right, the near arm and elbow in full profile and the rope ends visible, whole body in frame"
         + CAM_34),
        ("Panel 1: Start position. elbow 70–90°,",
         "Panel 1: Start position. elbow 70–90°, the near forearm pointing down and forward with the elbow clearly bent and "
         "the rope ends beside his waist,"),
        ("Panel 2: Far end of the movement (the turnaround). elbow 165–175°,",
         "Panel 2: Far end of the movement (the turnaround). elbow 165–175°, the near forearm pointing straight down with the "
         "elbow fully extended and the rope ends spread beside his hips - the elbow angle is visibly different from the first "
         "panel,"),
        ("Panel 3: Back at the start position, the loop completed. elbow 70–90°,",
         "Panel 3: Back at the start position, the loop completed. the same bent-elbow pose as panel 1: elbow 70–90°, the near "
         "forearm pointing down and forward and the rope ends beside his waist,"),
    ],
    'bench-dip': [
        ("Panel 1: Start position. elbows 165–180°, upper arms 15–35° behind torso",
         "Panel 1: Start position. elbows 165–180°, upper arms 15–35° behind torso, his body hanging in the air between the two "
         "bars with his hands on the bars beside his hips, nothing under him and both feet clear of the floor"),
        ("Panel 2: Far end of the movement (the turnaround). elbows 85–100°, upper arms 35–55° behind torso; E=S",
         "Panel 2: Far end of the movement (the turnaround). elbows 85–100°, upper arms 35–55° behind torso, his body sunk "
         "between the bars so the shoulders are lower than the elbows, still hanging in the air with nothing under him; E=S"),
        # main 17 Dec 06:53 point 3: the hanging condition has to be in ALL THREE panels, or the model drifts back
        # to the v1 failure (him sitting on a bench) in the third one.
        ("Panel 3: Back at the start position, the loop completed. elbows 165–180°, upper arms 15–35° behind torso",
         "Panel 3: Back at the start position, the loop completed. elbows 165–180°, upper arms 15–35° behind torso, the same "
         "as panel 1: his body hanging in the air between the two bars with his hands on the bars beside his hips, nothing "
         "under him and both feet clear of the floor"),
    ],
    'calf-press': [
        ("Side ¾, include rails and foot edge;, whole body in frame.",
         "Pure side view in profile, the rails, the foot edge and the whole leg visible, whole body in frame, and the camera "
         "does not move between panels."),
        ("Panel 1: Start position. dorsiflexion 10–20°,",
         "Panel 1: Start position. dorsiflexion 10–20°, the knee straight and staying straight, the ball of the foot on the "
         "lower edge of the platform and the heel low,"),
        ("Panel 2: Far end of the movement (the turnaround). plantar flexion 15–30°,",
         "Panel 2: Far end of the movement (the turnaround). plantar flexion 15–30°, ONLY the ankle changes: the heel is "
         "lifted high above the platform edge on the ball of the foot while the knee stays straight and the leg stays in "
         "profile,"),
        ("Panel 3: Back at the start position, the loop completed. dorsiflexion 10–20°,",
         "Panel 3: Back at the start position, the loop completed. the same as panel 1: dorsiflexion 10–20°, the knee "
         "straight, the ball of the foot on the lower edge of the platform and the heel low,"),
    ],
    'zottman-curl': [
        ("both hands and both wrists visible",
         "the near hand and wrist clearly visible and the far arm partly behind his torso"),
        ("Panel 3: Near the bottom the wrists rotate back from pronated to supinated, elbows 160-175 degrees, palms turning up again.",
         "Panel 3: Near the bottom the wrists rotate back from pronated to supinated, elbows 160-175 degrees, palms turning up "
         "again. THIS PANEL IS NOT THE SAME AS THE FIRST: the wrists are caught mid-rotation with the palms turning from down "
         "to up, which is the one thing that differs from panel 1."),
    ],
    'reverse-grip-row': [
        ("both ends visible",
         "the near plate seen at an angle and the far plate partly hidden behind his legs"),
    ],
    'side-plank': [
        ("h, whole body in frame.",
         "Pure side view, the supporting forearm, the stacked feet and the whole body line visible, whole body in frame, and "
         "the camera does not move between panels."),
        ("Panel 1: Start position. bodyweight only, flat on the floor",
         "Panel 1: Start position. bodyweight only, lying on his side with the hips down near the floor and the supporting "
         "forearm flat on the floor"),
        ("Panel 2: Far end of the movement (the turnaround). lifting the hips halfway, body forming a straight line.",
         "Panel 2: Far end of the movement (the turnaround). the hips lifted clear of the floor so the supporting ankle, hip and "
         "shoulder form one straight line, the supporting elbow directly under the shoulder, the top arm vertical"),
        ("Panel 3: Back at the start position, the loop completed. bodyweight only, flat on the floor",
         "Panel 3: Back at the start position, the loop completed. the same as panel 1: bodyweight only, lying on his side with "
         "the hips down near the floor and the supporting forearm flat on the floor"),
    ],
    'ab-rollout': [
        ("¾ side shows full spine and both plates;, whole body in frame.",
         "¾ side showing the full spine, the near plate seen at an angle and the far plate partly behind the bar; whole body "
         "in frame."),
        # the source sentence stops at "knee" - completed from the exercise itself (rollout from the knees, knees fixed)
        ("Elbows 160–175°, wrist 0–20° extension, knee",
         "Elbows 160–175°, wrist 0–20° extension, knees 90–110° bent and fixed with the knees staying on the floor while the "
         "hips extend"),
    ],
    'air-bike': [
        # main 17 Dec 06:53 point 4: no "mirror"/"mirrored" - the model can flip the drawing itself (and the rule
        # is that the drawing is never mirrored). The pose is written out in numbers instead, and main confirmed
        # the inference: the air bike is the alternating bicycle crunch, left shoulder to the right knee.
        ("Far end of the movement (the turnaround). mirrored Motion of the equipment: opposite shoulder moves toward "
         "knee rather than yanking elbow across.",
         "Far end of the movement (the turnaround). the opposite diagonal from panel 1: left shoulder toward the right "
         "knee, right knee 75–110° and hip 75–105° flexed, left knee 150–175° and hip 10–30° flexed, at the same "
         "bent-over-the-hips height as panel 1. Motion of the equipment: the opposite shoulder moves toward the knee "
         "rather than yanking the elbow across."),
    ],
    'crunch': [
        ("Panel 1: Start position. torso shoulder-to-hip line 0–8° to floor,",
         "Panel 1: Start position. lying on his back on the mat with his knees bent, both feet flat on the floor and his hands "
         "loose beside his temples, torso shoulder-to-hip line 0–8° to floor,"),
        ("Panel 3: Back at the start position, the loop completed. torso shoulder-to-hip line 0–8° to floor,",
         "Panel 3: Back at the start position, the loop completed. the same as panel 1: lying on his back on the mat, knees "
         "bent, both feet flat on the floor and his hands loose beside his temples, torso shoulder-to-hip line 0–8° to floor,"),
    ],
    'cable-crunch': [
        ("Panel 1: Start position. torso 0–20° forward from vertical",
         "Panel 1: Start position. kneeling on the mat with both shins on the floor and the rope ends held beside his head, "
         "torso 0–20° forward from vertical"),
        ("Panel 3: Back at the start position, the loop completed. torso 0–20° forward from vertical",
         "Panel 3: Back at the start position, the loop completed. the same as panel 1: kneeling on the mat with both shins on "
         "the floor and the rope ends beside his head, torso 0–20° forward from vertical"),
    ],
    'leg-raise': [
        ("Panel 1: Start position. hip flexion 10–25°,",
         "Panel 1: Start position. lying on the flat bench with his legs straight out and his hands on the bench grip, hip "
         "flexion 10–25°,"),
        ("Panel 3: Back at the start position, the loop completed. hip flexion 10–25°,",
         "Panel 3: Back at the start position, the loop completed. the same as panel 1: lying on the flat bench with his legs "
         "straight out and his hands on the bench grip, hip flexion 10–25°,"),
    ],
    'decline-crunch': [
        ("Panel 1: Start position. torso on pad 15–30° head-low from horizontal",
         "Panel 1: Start position. lying back on the decline bench with his head low, knees bent and his hands loose beside his "
         "head, torso on pad 15–30° head-low from horizontal"),
        ("Panel 3: Back at the start position, the loop completed. torso on pad 15–30° head-low from horizontal",
         "Panel 3: Back at the start position, the loop completed. the same as panel 1: lying back on the decline bench with "
         "his head low, knees bent and his hands loose beside his head, torso on pad 15–30° head-low from horizontal"),
    ],
}


def main():
    bad = 0
    for pid, pairs in EDITS.items():
        p = os.path.join(D, '%s.txt' % pid)
        s = open(p).read()
        for a, b in pairs:
            if a not in s:
                print('MISS %-18s %s' % (pid, a[:70]))
                bad += 1
                continue
            s = s.replace(a, b, 1)
        open(p, 'w').write(s)
    print('applied, %d misses' % bad)
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
