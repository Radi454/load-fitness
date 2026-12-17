import os, re, sys
sys.path.insert(0, '/downloads/work/anim')
import mktriptych2 as M

CORR = {
 'bench-press': "The near arm must read as ONE continuous limb — shoulder, upper arm, elbow, forearm, wrist — with a clear "
   "crease at the elbow and no melted overlap; the bar is one continuous shaft with a plate on each end, drawn well away "
   "from his face in every panel, and the grip is fully readable as the bar comes down to his chest.",
 't-bar-row': "The V-handle must be unmistakable: a solid V-shaped handle with both hands wrapped around it, fingers and "
   "thumbs visible, clearly separate from his legs. The whole station — anchored bar, plates on the floor, handle — stays "
   "in exactly the same place in all three panels, and nothing is cut by the frame.",
 'arnold-press': "Both dumbbells, both arms and both hands are fully inside the panel with a margin at every edge — nothing "
   "cut by the frame. The rotation must read: panel 1 palms facing forward, panel 2 halfway through the rotation with the "
   "palms facing each other and the elbows out, panel 3 palms facing forward again at the top.",
 'dumbbell-shoulder-press': "Both dumbbells, both arms and both hands are fully inside the panel with a margin at every edge, "
   "nothing cut by the frame. The palms face forward in all three panels and the wrists stay stacked over the elbows.",
 'barbell-shoulder-press': "The bar is one rigid straight shaft: identical length, identical shape and identical position in "
   "all three panels. It never bends, curves or changes shape between panels.",
 'overhead-triceps-extension': "The whole upper arm, the elbow and both hands are fully inside the panel, nothing cut by the "
   "frame, and the grip on the dumbbell is readable in every panel.",
 'rear-delt-raise': "The equipment is a CABLE machine and there is not a single dumbbell anywhere in the image: two "
   "floor-to-ceiling posts, one pulley at shoulder height on each post, a weight stack in each post, and a taut cable from "
   "each pulley down to the D-handle in his hand. Both cables and both handles are fully visible in all three panels.",
 'front-raise': "The shoulder, the whole arm and the dumbbell are fully inside the panel with a margin at every edge; no part "
   "of the body or the dumbbell is cut by the frame.",
 'lateral-raise': "The dumbbell is fully inside the panel in every shot, the character is exactly the same size in all three "
   "panels, and no fragment of any object appears at the frame edge.",
 'back-extension': "His head and both arms are fully inside the panel and never cut by the frame; the torso position is "
   "identical in panels 1 and 3.",
 'chin-up': "The bar and its two uprights sit in exactly the same place in all three panels and never move between panels. "
   "The grip is underhand: the palms face him, the thumbs are wrapped over the bar.",
 'pull-up': "The bar and its two uprights sit in exactly the same place in all three panels and never move between panels. "
   "The grip is overhand: the palms face away from him, the thumbs are wrapped over the bar.",
 'dumbbell-fly': "The two dumbbells never overlap or interpenetrate each other. The face and the shirt each have one clean "
   "single outline, with no doubled, ghost or offset outline anywhere.",
 'v-bar-pulldown': "Behind his head there is only the plain background: no extra skin-coloured shape, no second head, neck "
   "or arm behind him.",
 'dumbbell-bench': "Each dumbbell carries one plate only at each end — no extra or floating plate. The bench sits at exactly "
   "the same angle, size and place in all three panels.",
}

if __name__ == '__main__':
    n = 0
    for ex, corr in CORR.items():
        f1 = '/downloads/work/anim/%s-f1.txt' % ex
        f4 = '/downloads/work/anim/%s-f4.txt' % ex
        f7 = '/downloads/work/anim/%s-f7.txt' % ex
        if not all(os.path.exists(p) for p in (f1, f4, f7)):
            print('MISSING frames for', ex); continue
        M.build(ex, f1, f4, f7, '/downloads/work/tri2', correction=corr)
        n += 1
    print('corrections applied to', n, 'prompts')
