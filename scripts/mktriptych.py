"""build a 3-panel triptych prompt (start / key point / end) from the 8 frame prompts of one exercise."""
import re, os, glob, sys
HEAD=("Single image: a triptych of three equal vertical panels side by side, no dividing lines, no border, no text, no labels, "
"no numbers. ONLY ONE PERSON IN EACH PANEL: exactly one character per panel, no second figure, no extra body, no reflection. "
"The SAME cartoon character in all three panels: a heavy muscular bodybuilder with a black flat-top haircut, thick black "
"eyebrows, a black moustache, thick black outline, flat cel shading, white tank top, navy blue shorts with a white side stripe "
"and white sneakers, exactly the character in the reference image, identical face, identical body proportions, identical "
"clothing. Flat plain light gray background (#ECECEC) in all three panels, no shadow on the background, no floor line. "
"Each panel is a complete picture on its own: the character and the equipment sit fully inside their own panel with at least "
"an 8 percent margin on every side; nothing may run past a panel edge or be cut off. Separate the three panels with a thin "
"strip of the plain background. The camera is LOCKED and the scene is static: the floor, the bench, the machine and his body "
"stay at exactly the same size and place in all three panels; only the equipment travels. %s ")
EXPR={'calm':' Expression: calm and neutral, only a faint closed-mouth smile.',
      'focus':' Expression: focused, eyebrows slightly lowered, lips pressed together, no smile.',
      'effort':' Expression: effort, sweat drops on the forehead and temple, mouth open breathing hard or teeth gritted.'}
TECH=(" His hands stay on the equipment in every panel and the equipment is clearly separate from his body: nothing is fused "
      "to his chest, stomach, neck or face. No tool, cable or bar crosses his face.")
def parts(path):
    t=open(path).read()
    eq=re.search(r'(?:^|Equipment: )(.*?) Camera: (.*?), whole body', t)
    pose=re.search(r'Pose: (.*?)(?: Expression:| His hands stay)', t)
    if not (eq and pose): return None
    return eq.group(1).strip(), eq.group(2).strip(), pose.group(1).strip()
def build(ex, f_start, f_key, f_end, outdir='/downloads/work/tri'):
    a=parts(f_start); b=parts(f_key); c=parts(f_end)
    if not (a and b and c): return None
    eq,cam=a[0],a[1]
    s=(HEAD % ('Equipment: %s Camera: %s, whole body in frame.' % (eq,cam)))
    s+=' Panel 1: %s%s Panel 2: %s%s Panel 3: %s%s' % (a[2],EXPR['calm'],b[2],EXPR['effort'],c[2],EXPR['focus'])
    s+=TECH
    os.makedirs(outdir,exist_ok=True)
    p=os.path.join(outdir,ex+'.txt'); open(p,'w').write(s)
    return p
if __name__=='__main__':
    made=0; bad=[]
    for f1 in sorted(glob.glob('/downloads/work/anim/*-f1.txt')):
        ex=os.path.basename(f1)[:-7]
        if ex.endswith('-anim'): continue
        f4='/downloads/work/anim/%s-f4.txt'%ex; f7='/downloads/work/anim/%s-f7.txt'%ex
        if not (os.path.exists(f4) and os.path.exists(f7)): bad.append(ex); continue
        if build(ex,f1,f4,f7): made+=1
        else: bad.append(ex)
    print('triptych prompts:',made,'| problems:',bad)
