# Generates icon.png (512x512): pink rounded square, white play triangle, two "echo" arcs.
# Run: python scripts/make-icon.py
from PIL import Image, ImageDraw
from pathlib import Path

S = 512
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle([16, 16, S - 16, S - 16], radius=112, fill=(233, 30, 99, 255))
d.polygon([(150, 150), (150, 362), (318, 256)], fill=(255, 255, 255, 255))
for r, w in ((110, 22), (160, 20)):
    d.arc([256 - r + 10, 256 - r, 256 + r + 10, 256 + r], start=-38, end=38, fill=(255, 255, 255, 200), width=w)
img.save(Path(__file__).resolve().parent.parent / 'icon.png')
print('icon.png written')
