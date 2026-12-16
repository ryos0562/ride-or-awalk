"""Make the app icons from the 1024 master (Gemini 1-B: a sneaker with a railway-track sole, wine red + gold).

Run: python tools/gen_icons.py [maskable scale, default 0.82]

Outputs to public/icons/:
  icon-192.png, icon-512.png          purpose "any" (full bleed; the OS rounds the corners)
  maskable-192.png, maskable-512.png  purpose "maskable" (the shoe scaled into the 80% safe circle)
  apple-touch-icon.png                180 x 180, opaque
  favicon-32.png
and a preview sheet work/icon-preview.png (rounded squares at several sizes, circle crops, the safe circle in cyan).
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "tools" / "brand" / "logo-master.jpg"
OUT = ROOT / "public" / "icons"
PREVIEW = ROOT / "work" / "icon-preview.png"
MASK_SCALE = float(sys.argv[1]) if len(sys.argv) > 1 else 0.82

master = Image.open(SRC).convert("RGB")
assert master.size == (1024, 1024), master.size


def maskable(img: Image.Image, scale: float) -> Image.Image:
    """Shrink the art so the shoe sits inside the safe circle (radius 40%).
    The margin is the background gradient (from the four corner colours); along the top, the edge row is stretched
    so the leg keeps running off the top instead of stopping at a hard line."""
    n = img.width
    s = round(n * scale)
    pad = (n - s) // 2
    small = img.resize((s, s), Image.LANCZOS)
    corners = Image.new("RGB", (2, 2))
    for (x, y), (cx, cy) in {(0, 0): (0, 0), (1, 0): (n - 12, 0), (0, 1): (0, n - 12), (1, 1): (n - 12, n - 12)}.items():
        corners.putpixel((x, y), img.crop((cx, cy, cx + 12, cy + 12)).resize((1, 1), Image.BOX).getpixel((0, 0)))
    out = corners.resize((n, n), Image.BILINEAR)
    out.paste(small.crop((0, 0, s, 1)).resize((s, pad)), (pad, 0))  # top: continue the leg
    out.paste(small, (pad, pad))
    return out


OUT.mkdir(parents=True, exist_ok=True)
m = maskable(master, MASK_SCALE)
master.resize((512, 512), Image.LANCZOS).save(OUT / "icon-512.png", optimize=True)
master.resize((192, 192), Image.LANCZOS).save(OUT / "icon-192.png", optimize=True)
m.resize((512, 512), Image.LANCZOS).save(OUT / "maskable-512.png", optimize=True)
m.resize((192, 192), Image.LANCZOS).save(OUT / "maskable-192.png", optimize=True)
master.resize((180, 180), Image.LANCZOS).save(OUT / "apple-touch-icon.png", optimize=True)
master.resize((32, 32), Image.LANCZOS).save(OUT / "favicon-32.png", optimize=True)


# ---------- preview ----------
def rounded(img: Image.Image, size: int, r: float = 0.22) -> Image.Image:
    im = img.resize((size, size), Image.LANCZOS)
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * 4 - 1, size * 4 - 1), radius=int(size * 4 * r), fill=255)
    out = Image.new("RGB", (size, size), (70, 72, 90))
    out.paste(im, (0, 0), mask.resize((size, size), Image.LANCZOS))
    return out


def circle(img: Image.Image, size: int, safe: bool) -> Image.Image:
    im = img.resize((size, size), Image.LANCZOS)
    mask = Image.new("L", (size * 4, size * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
    out = Image.new("RGB", (size, size), (70, 72, 90))
    out.paste(im, (0, 0), mask.resize((size, size), Image.LANCZOS))
    if safe:  # the 80% safe zone of maskable icons
        d = ImageDraw.Draw(out)
        r = size * 0.4
        d.ellipse((size / 2 - r, size / 2 - r, size / 2 + r, size / 2 + r), outline=(0, 255, 255), width=2)
    return out


sheet = Image.new("RGB", (900, 330), (70, 72, 90))
x = 10
for s in (128, 96, 64, 48, 32):
    sheet.paste(rounded(master, s), (x, 10))
    x += s + 16
sheet.paste(circle(m, 300, True), (560, 15))
x = 10
for s in (96, 64, 48):
    sheet.paste(circle(m, s, False), (x, 180))
    x += s + 16
PREVIEW.parent.mkdir(exist_ok=True)
sheet.save(PREVIEW)
print("icons written to", OUT, "| maskable scale", MASK_SCALE)
