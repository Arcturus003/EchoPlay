"""Android launcher icons from the desktop icon.png, so the phone shows the same icon.

Adaptive icon: the launcher masks a 108dp layer down to its own shape; the visible part is the
middle 72dp. The desktop tile (the dark rounded square) fills exactly that part of the foreground,
and the background colour is the tile's colour, so any mask shape shows the same tile.
Run: python android-build/icons.py   (from akilli-oynatici/)
"""
from PIL import Image, ImageDraw

SRC = 'icon.png'
RES = 'android/app/src/main/res'
DENSITIES = {'mdpi': 1, 'hdpi': 1.5, 'xhdpi': 2, 'xxhdpi': 3, 'xxxhdpi': 4}

icon = Image.open(SRC).convert('RGBA')
tile = icon.crop(icon.getbbox())                       # the rounded square, without the transparent margin
bg = tile.getpixel((tile.width // 2, tile.height // 10))  # tile colour, above the camera

for name, k in DENSITIES.items():
    layer = round(108 * k)
    seen = round(72 * k)
    fg = Image.new('RGBA', (layer, layer), (0, 0, 0, 0))
    # A little larger than the visible part: the tile's own rounded corners fall outside the mask
    t = tile.resize((round(seen * 1.06),) * 2, Image.LANCZOS)
    fg.alpha_composite(t, ((layer - t.width) // 2,) * 2)
    fg.save(f'{RES}/mipmap-{name}/ic_launcher_foreground.png')

    size = round(48 * k)                                # legacy icons (launchers without adaptive icons)
    legacy = icon.resize((size, size), Image.LANCZOS)
    legacy.save(f'{RES}/mipmap-{name}/ic_launcher.png')
    mask = Image.new('L', (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    round_icon = Image.new('RGBA', (size, size), bg)
    round_icon.alpha_composite(tile.resize((round(size * 1.06),) * 2, Image.LANCZOS), (-round(size * 0.03),) * 2)
    round_icon.putalpha(mask.resize((size, size), Image.LANCZOS))
    round_icon.save(f'{RES}/mipmap-{name}/ic_launcher_round.png')

with open(f'{RES}/values/ic_launcher_background.xml', 'w', encoding='utf-8', newline='\n') as f:
    f.write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
            f'    <color name="ic_launcher_background">#{bg[0]:02X}{bg[1]:02X}{bg[2]:02X}</color>\n</resources>\n')
print('background', '#%02X%02X%02X' % bg[:3])
