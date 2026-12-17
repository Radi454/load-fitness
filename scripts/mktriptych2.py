"""Clean 3-shot triptych prompt builder (start / key point / end).

The old builder leaked the single-panel header of the frame prompts into the triptych prompt
("...Equipment: Single image: ONE panel only... Equipment: <real>"), so every prompt carried
contradictory instructions. This version takes the LAST Equipment/Camera pair and the LAST Pose
in each frame prompt, which is the real one.
"""
import re, os, glob, sys, json

HEAD = ("Single image: a triptych of three equal vertical panels side by side, separated by a thin strip of the plain "
"background, no dividing lines, no border, no text, no labels, no numbers. ONE PERSON IN EACH PANEL: exactly one "
"character per panel, no second figure, no extra body, no duplicate limbs, no reflection. The SAME cartoon character "
"in all three panels: a heavy muscular bodybuilder with a black flat-top haircut, thick black eyebrows, a black "
"moustache, thick black outline, flat cel shading, white tank top, navy blue shorts with a white side stripe and "
"white sneakers, exactly the character in the reference image, identical face, identical body proportions, identical "
"clothing, identical size. Flat plain light gray background (#ECECEC) in all three panels, no shadow on the "
"background, no floor line. Each panel is a complete picture on its own: the character and the whole equipment sit "
"fully inside their own panel with at least an 8 percent margin on every side, nothing cut off at any edge. The "
"camera is LOCKED: the machine, the floor and his body stay at exactly the same size and place in all three panels, "
"and only the equipment travels through the movement. Equipment: %s Camera: %s, whole body in frame.")

EXPR = {'calm': ' Expression: calm and neutral, only a faint closed-mouth smile.',
        'focus': ' Expression: focused, eyebrows slightly lowered, lips pressed together, no smile.',
        'effort': ' Expression: effort, sweat drops on the forehead and temple, mouth open breathing hard or teeth gritted.'}

TECH = (" His hands stay on the equipment in every panel and the equipment is clearly separate from his body: nothing "
"fused to his chest, stomach, neck or face. No tool, cable or bar crosses his face. His hands read as a real grip in "
"every panel: all five fingers wrapped around the bar or handle with the thumb closed over it. Every limb reads as one "
"continuous piece — shoulder, upper arm, elbow, forearm, wrist — with a clear outline at the joint, no melted or "
"interpenetrating parts, and every bar or handle is drawn as one continuous shaft with a plate on each end.")

def pick(pattern, text):
    ms = list(re.finditer(pattern, text))
    return ms[-1] if ms else None

def parts(path):
    t = open(path).read()
    m = pick(r'Equipment: (.*?) Camera: (.*?), whole body', t)
    p = pick(r'Pose: (.*?)(?: Expression:| His hands stay)', t)
    if not (m and p):
        return None
    return m.group(1).strip(), m.group(2).strip(), p.group(1).strip()

def build(ex, f_start, f_key, f_end, outdir, correction=None):
    a, b, c = parts(f_start), parts(f_key), parts(f_end)
    if not (a and b and c):
        return None
    eq, cam = a[0], a[1]
    s = HEAD % (eq, cam)
    s += ' Panel 1: %s%s Panel 2: %s%s Panel 3: %s%s' % (a[2], EXPR['calm'], b[2], EXPR['effort'], c[2], EXPR['focus'])
    s += TECH
    if correction:
        s += ' ' + correction
    os.makedirs(outdir, exist_ok=True)
    p = os.path.join(outdir, ex + '.txt')
    open(p, 'w').write(s)
    return p

if __name__ == '__main__':
    outdir = sys.argv[1] if len(sys.argv) > 1 else '/downloads/work/tri2'
    made, bad = 0, []
    for f1 in sorted(glob.glob('/downloads/work/anim/*-f1.txt')):
        ex = os.path.basename(f1)[:-7]
        if ex.endswith('-anim'):
            continue
        f4 = '/downloads/work/anim/%s-f4.txt' % ex
        f7 = '/downloads/work/anim/%s-f7.txt' % ex
        if not (os.path.exists(f4) and os.path.exists(f7)):
            bad.append(ex); continue
        if build(ex, f1, f4, f7, outdir):
            made += 1
        else:
            bad.append(ex)
    print('clean triptych prompts:', made, '->', outdir)
    print('problems:', bad)
