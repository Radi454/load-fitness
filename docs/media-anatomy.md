# Anatomy art: source, licence, and how it is generated

## Source

BodyParts3D, Database Center for Life Science (DBCLS), LSDB Archive.
Archive used: `isa_BP3D_4.0_obj_99.zip` (2,234 OBJ meshes, 142,717,267 bytes,
`Compatibility version : 4.0` in every file header).

- Licence page: https://dbarchive.biosciencedbc.jp/en/bodyparts3d/lic.html
- Release notice used: https://dbarchive.biosciencedbc.jp/update_histories/180
  (2026-11-26: "The BodyParts3D download data provided through this system have been
  updated to CC BY 4.0"; it also notes that some OBJ files in circulation still carry
  CC BY-SA 2.1 Japan header comments and that CC BY 4.0 is the effective licence.)

Licence: CC BY 4.0. The licence page grants, explicitly, the right to "freely
redistribute part or whole of the data from this database" and to "freely create and
distribute database and other derivative works based on part or whole of the data",
subject to attribution.

## Attribution string (verbatim, as the licence page specifies it)

    BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International

This string is reproduced in `assets/media/anatomy/bp3d/ATTRIBUTION.txt` and shown in
Settings > Credits.

## How the art is generated

1. Each OBJ carries its organ id in the header line `# Representation ID : BP####`;
   the filename (`FJ####`) is not the organ id. Group membership is resolved by
   matching the English part name in `isa_parts_list_e.txt`.
2. Meshes are projected orthographically (front looks along -Y, back along +Y) into a
   512x768 raster, each part filled as a closed silhouette, skin first in the palest
   tone, then unlit muscle groups, then the highlighted group in blue.
3. Output: six card renders `card-<group>.webp` (512x768). The neutral front/back
   plates are NOT included yet: a flat silhouette fill of whole muscle groups merges
   into one block with no seams, so the plate reads as a blob. It needs per-group
   seam lines or shading before it can stand in for the current plates.

No mesh geometry is edited and no third-party art is merged into these files.

## Known coverage gap in this release

The release has **no latissimus dorsi and no rectus abdominis** part. Verified against
all 2,234 OBJ `English name` headers and `isa_parts_list_e.txt`; the only abdominal-wall
muscle present is external oblique, and nothing in the back matches "latiss".

Consequence: `card-back.webp` lights trapezius + erector spinae + posterior deltoid and
`card-core.webp` lights external oblique only. Neither card represents its full group.
Do not ship those two as the visual truth for "Back" and "Core". Options: keep the
existing line art for those two cards, or supplement the back and core from a second
CC BY-compatible mesh source and record it in this file.
