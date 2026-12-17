#!/usr/bin/env python3
"""mkprompt.py - turn a tri2 source prompt into a generation prompt that cannot fight the gates.

main 17 Dec 06:34: if the gate measures something and the prompt asks for the opposite, the gate loses.
So this transform strips every clause that describes something the approved library does NOT have, and
adds the clauses that stop the failures I have already paid for with a render:

  - "a black moustache" (in EVERY tri2 source)      -> clean upper lip, no moustache, no beard
  - per-panel Expression sentences, sweat, teeth     -> one calm closed-mouth face block, no sweat, no teeth
  - (missing) panel gutter                           -> #ECECEC, never white, no line
  - (missing) no text                                -> no letters in any language, no labels, no numbers
  - (missing) fixed order                            -> panel 1 = START, panel 2 = FAR END, panel 3 = START
  - (missing) the approved face                      -> open eyes with sclera and pupil, never dots

usage: python3 scripts/mkprompt.py <id> [<id> ...]      -> prompts/p2/<id>-v1.txt (or -vN if taken)
The joint angles, the Equipment and the Camera sentence are kept VERBATIM: they are the exercise.
"""
import os
import re
import sys

FACEOLD = (' The same character as the reference image: black flat-top haircut, thick black eyebrows, black moustache, white tank top, navy shorts with a white side stripe, white sneakers, thick black outline, flat cel shading. Identical face and proportions in all three panels. ')

FACE = (" FACE, identical in all three panels and identical to the second reference image: black flat-top haircut "
        "with a pointed widow's peak on the forehead, thick angular black eyebrows, OPEN eyes with white sclera and "
        "a dark round pupil in each eye (never black dots, never closed eyes), a closed-mouth smile, a clean upper "
        "lip with NO MOUSTACHE, NO BEARD and NO STUBBLE, one small dimple dot on the chin, no sweat, no teeth, "
        "eyes wide, eyebrows relaxed. ")
SIZE = (' The FIGURE IS EXACTLY THE SAME SIZE IN ALL THREE PANELS: the same head width and head height, the same shoulder width, the same shoe size, the same distance from the top of the head to the shoes, the same short leg and arm lengths. The camera does not move, does not zoom and does not tilt between panels.')
TAIL = (" The gap between the panels is the SAME light gray as the background (#ECECEC), never white, and there is "
        "no drawn line, frame or border anywhere. There is NO TEXT ANYWHERE in the image: no letters in any "
        "language, no Arabic, no Latin, no numbers, no labels, no captions, no arrows, no letters or numbers on "
        "the plates, the machine or the clothing. The panel order is FIXED: the FIRST panel is the START position, "
        "the SECOND panel is the FAR END of the movement, the THIRD panel is the START position again, exactly the "
        "same pose as the first panel.")


CAMERA_BASE = (' THE CAMERA IS IDENTICAL IN ALL THREE PANELS: the view named above is the view in every panel - the '
               'same distance, the same height, the same angle, the same side of his body toward the camera - and no '
               'panel switches to a straight-on front view unless the camera sentence above asks for one.')
CAMERA_34 = (' The camera is a THREE-QUARTER view in every panel: the near plate is seen at an angle and the far plate '
             'is partly hidden behind the bar, and no panel is drawn as a front view with both plates flat across the '
             'frame.')


def camera_clause(s):
    """main 17 Dec 06:50: the camera rule belongs in the tool, not in my memory.

    deadlift was tried FOUR times: a hand-added lock sentence, the camera sentence rewritten (no "both plates
    visible", explicit near/far plate wording), this clause, and finally the asymmetry written inside panel 2's own
    line ("his left shoulder is nearer the camera, his right arm partly hidden ..."). Every one came back with a
    dead-on FRONT view in the middle panel.

    THE RULE IS THEREFORE THE OTHER WAY (main 17 Dec 06:51): the middle frame of a triptych gets symmetrised by the
    model, and no camera wording beats it. Do not spend renders fighting it. Keep this clause (it is harmless and it
    does help the outer panels), but if a page's MIDDLE panel is a standing pose and the camera matters, expect a
    frontal middle panel and decide before rendering whether that is acceptable. The one thing that does work is
    choosing a camera for the whole page where the middle pose cannot be symmetrised (a bent-over or squatting middle
    panel is never drawn frontally).
    """
    m = re.search(r'Camera:\s*(.*?)(?=\sPanel 1:|$)', s)
    cam = m.group(1) if m else ''
    return CAMERA_BASE + (CAMERA_34 if ('\u00be' in cam or '3/4' in cam) else '')

def dedupe_motion(s):
    """drop a "Motion of the equipment: X." sentence whose X already appears earlier in the text.

    calf-press carries the same sled sentence twice, the second time as a truncated fragment after the stray
    "Side" token; keeping it puts a broken half-sentence at the end of panel 2, which is the text the model
    draws that panel from."""
    def norm(t):
        return re.sub(r'[^a-z0-9]+', '', t.lower())
    cuts = []
    for m in re.finditer(r'Motion of the equipment:\s*(.*?)\.', s):
        body = norm(m.group(1))
        if body and body in norm(s[:m.start()]):
            cuts.append((m.start(), m.end()))
    for a, b in reversed(cuts):
        s = s[:a] + s[b:]
    return s


def transform(s):
    # 1. the moustache the library does not have
    s = re.sub(r',?\s*a black moustache', '', s, flags=re.I)
    s = re.sub(r',?\s*thick solid black moustache', '', s, flags=re.I)
    # 2. per-panel expression sentences: sweat, teeth, eyebrows
    s = re.sub(r'\s*Expression:[^.]*\.', '', s)
    s = re.sub(r'\s*sweat drops?[^.,]*[,.]?', ' ', s, flags=re.I)
    s = re.sub(r'\s*mouth open breathing hard or teeth gritted', '', s, flags=re.I)
    # 2b. THE TEMPLATE BUG (main 17 Dec 06:53): the tri2 sources leave a stray camera fragment at the end of
    # a panel block - a bare "Side" before the Expression sentence (cable-crunch, leg-raise) or "Side Motion
    # of the equipment: ..." with the motion sentence duplicated and a ";." on the end (calf-press). Stripped
    # here, in the generator, not by hand in one file: fixing it per prompt means it comes back on the next 12.
    # "Side" is kept only where it is followed by a view word, which is what the real Camera sentence does.
    s = re.sub(r'\s+Side\b(?!\s*(?:\u00be|3/4|front|view|angle|profile))', ' ', s)
    s = re.sub(r';\s*\.', '.', s)
    s = dedupe_motion(s)
    # 3. the face block goes right after the character description (before the background clause)
    s = s.replace(' Flat plain light gray background', face_clause() + 'Flat plain light gray background', 1)
    if FACE not in s:
        s = face_clause() + s
    return re.sub(r'\s+', ' ', s).strip() + SIZE + camera_clause(s) + TAIL



def face_clause():
    """FACE=old -> the character clause the two pages Ibrahim approved were rendered with (bench-press v15,
    t-bar-row v14: thick black eyebrows + black moustache, NO eye sentence). FACE=new (default) -> the block
    that produced big white eyes and no moustache. The batch of 22 was rendered with FACE=new.
    """
    return FACEOLD if os.environ.get('FACE', 'new').lower() == 'old' else FACE


def main():
    for i in sys.argv[1:]:
        src = 'prompts/tri2/%s.txt' % i
        s = open(src).read()
        out = transform(s)
        outdir = os.environ.get('OUTDIR')
        if outdir:
            os.makedirs(outdir, exist_ok=True)
            p = os.path.join(outdir, '%s.txt' % i)
        else:
            v = 1
            while os.path.exists('prompts/p2/%s-v%d.txt' % (i, v)):
                v += 1
            p = 'prompts/p2/%s-v%d.txt' % (i, v)
        open(p, 'w').write(out)
        bad = [w for w in ('sweat', 'gritted') if w in out.lower()]
        mou = 'MOUSTACHE' in out and 'a black moustache' in out.lower()
        print('%-42s %5d chars  banned=%s positive-moustache=%s' % (p, len(out), bad or 'none', mou))


if __name__ == '__main__':
    main()
