# Grid prompt template (every page)

## Rule 1 - PANEL ORDER (non-negotiable)
The composer maps the source panels as: cell 0 = END, cell 1 = KEY POINT, cell 2 = START.
So every prompt describes the three panels LEFT TO RIGHT = END | KEY POINT | START.
Never write "PANEL 1 (left) = the lowest position" - that produces a reversed grid.
If a prompt has already been written START-first, run `python3 scripts/swap3.py in.png out.png`
(pure thirds paste, no resampling) before `build_page.py`.

## Rule 2 - one expression
One calm-face sentence covering all three panels. Never ask for a different expression per panel
("determined face, eyebrows pulled together" is what made three pages read angry).

## Rule 3 - the reference line
Every prompt starts from the page's numbered line in work/specs/batch0*.txt and the report names
that line. Constraints written as NOT/never in the line are hard gates, not suggestions.

## Rule 4 - size
The man's height in the frame (hair top to sole / 517) must land in 62-74%. p6 is excluded.

## Blocks to paste (keep verbatim)
- Camera: same camera, distance, angle and zoom in all three panels.
- Framing: whole man and machine inside the frame, clear band above the hair and under the shoes,
  nothing touching the top or bottom edge, same floor position.
- Character: exactly the man in the two reference images, reference proportions, same head size in
  all three panels, plain white tank top, navy shorts with one thin white stripe, white sneakers.
- Shirt: one clean flat white colour, no grey patches, blotches, smudges, crease lines or extra
  shading marks - only the black outline and the flat white fill.
- Expression: relaxed eyebrows not pulled together, both eyes WIDE OPEN with a drawn white eyeball
  and a dark round pupil looking forward, mouth closed in a slight friendly smile. No frown, no
  clenched jaw, no bared teeth, no squinting, no closed eyes, no sweat drops.
- Tail: no text, no letters, no numbers, no watermark, no border.

## Rule 1b - how to fix a reversed prompt (learned 15/12)
`swap3.py` reverses the whole image by thirds. That is only safe when the panels are cut exactly on
thirds. When they are not, the swap drags slivers of the neighbouring panel into a cell - on p19 it
pulled floating dumbbell fragments into the KEY and START cells, which line 17 explicitly flags.
Correct method for a START-first prompt: run `scripts/panel_split.py <src> <prefix>` (real gutters),
then `scripts/compose3ar.py /tmp/_ps_cell1.png /tmp/_ps_cell2.png /tmp/_ps_cell3.png <out>` - i.e.
feed the cells in source order, which puts START last. Then run pagegate.
