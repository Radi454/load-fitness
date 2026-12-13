"""Derive every icon from the approved logo file. Run by hand, outputs committed.

    python3 scripts/brand-icons.py            # needs Pillow, not used by CI

The approved file (src/assets/brand/one-more-logo.png) is a face inside a dark
and sky frame with the ONE MORE wordmark under it. Nothing here redraws any of
it: the frame and the face are cropped out of that one file and scaled.

    icons/icon-16.png  icon-32.png  icon-48.png      favicon
    icons/apple-touch-icon-180.png                   iOS home screen
    icons/icon-192.png  icon-512.png                 manifest, purpose any
    icons/maskable-512.png                           manifest, purpose maskable
    src/assets/brand/mark.png                        the header mark, transparent

Two numbers per output, and both are visible in the file:

  inset   how much of the square the frame fills. 0.92 for the icons a launcher
          shows as-is; 0.72 for the maskable one, whose art has to survive being
          cropped to a circle covering the central 80% of the square.
  zoom    the face inside the frame, scaled about the disc's centre. The 32px
          icon is the size that decides it: at 1.0 the face softens into a
          smudge there, so the icons use 1.08. The frame is untouched (the
          scaled disc is clipped to the frame's inner edge), and the header mark
          keeps 1.0, where it is drawn at 34 CSS px and needs no help.
"""
from PIL import Image, ImageDraw

SOURCE = 'src/assets/brand/one-more-logo.png'
BG = (244, 248, 252, 255)          # #F4F8FC: the app background and manifest colour
CX, CY, R_OUT = 649.5, 511.5, 430.0  # the frame in the approved file, from its own alpha
R_IN = 376.5                         # where the frame's inner edge meets the light disc
ICON_ZOOM, ICON_INSET = 1.08, 0.92
MASKABLE_INSET = 0.72
MARK_ZOOM, MARK_INSET, MARK_SIZE = 1.0, 0.99, 128

side = int(round(2 * R_OUT))
frame = Image.open(SOURCE).convert('RGBA').crop(
    (round(CX - R_OUT), round(CY - R_OUT), round(CX + R_OUT), round(CY + R_OUT)))


def face_zoom(k):
    if k == 1.0:
        return frame
    d = int(round(2 * R_IN))
    disc = frame.crop((side // 2 - d // 2, side // 2 - d // 2, side // 2 + d // 2, side // 2 + d // 2))
    scaled = disc.resize((int(round(d * k)),) * 2, Image.LANCZOS)
    mask = Image.new('L', (side, side), 0)
    ImageDraw.Draw(mask).ellipse((side // 2 - R_IN, side // 2 - R_IN, side // 2 + R_IN, side // 2 + R_IN), fill=255)
    layer = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    layer.alpha_composite(scaled, ((side - scaled.width) // 2,) * 2)
    out = frame.copy()
    out.paste(layer, (0, 0), mask)
    return out


def draw(size, inset, zoom, bg):
    canvas = Image.new('RGBA', (size, size), bg)
    inner = max(1, int(round(size * inset)))
    art = face_zoom(zoom).resize((inner, inner), Image.LANCZOS)
    canvas.alpha_composite(art, ((size - inner) // 2,) * 2)
    return canvas


def main():
    for size in (16, 32, 48):
        draw(size, ICON_INSET, ICON_ZOOM, BG).save(f'../icons/icon-{size}.png')
    draw(180, ICON_INSET, ICON_ZOOM, BG).save('../icons/apple-touch-icon-180.png')
    draw(192, ICON_INSET, ICON_ZOOM, BG).save('../icons/icon-192.png')
    draw(512, ICON_INSET, ICON_ZOOM, BG).save('../icons/icon-512.png')
    draw(512, MASKABLE_INSET, ICON_ZOOM, BG).save('../icons/maskable-512.png')
    draw(MARK_SIZE, MARK_INSET, MARK_ZOOM, (0, 0, 0, 0)).save('src/assets/brand/mark.png')
    print('wrote 7 icons and the header mark')


if __name__ == '__main__':
    main()
