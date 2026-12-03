"""Stamp a big, see-through red "AISHA ALIYU" diagonally across images.

Usage:
  python watermark.py --new                 # watermark every image in this git repo not yet done
  python watermark.py OUTPUT_DIR img.png    # write watermarked copies elsewhere (previews)

--new keeps a list of finished images (by fingerprint) in
.github/watermark/watermarked.txt, so nothing is stamped twice and a
replaced image gets stamped again.
"""
import hashlib
import math
import subprocess
import os
import sys

from PIL import Image, ImageDraw, ImageFont

TEXT = "AISHA ALIYU"
RED = (235, 47, 51)        # brand Scarlet Red #EB2F33
COLORS = {"red": RED, "white": (255, 255, 255)}
OPACITY_LIGHT = 0.14       # on light images (0 = invisible, 1 = solid)
OPACITY_WHITE = 0.22       # on near-white images, where faint red disappears
OPACITY_DARK = 0.14        # on dark images, where red shows less
ANGLE = 30                 # degrees, text runs bottom-left to top-right
FONTS = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]


def font(size):
    for path in FONTS:
        if os.path.exists(path):
            return ImageFont.truetype(path, size)
    raise SystemExit("No bold font found")


def watermark(src, dst, color=None, size=0.85, opacity=None):
    img = Image.open(src)
    fmt = img.format
    base = img.convert("RGBA")
    w, h = base.size

    # One big name across the center. The tilt follows the image's shape
    # (flatter on wide images) but never goes steeper than ANGLE.
    angle = min(ANGLE, math.degrees(math.atan2(h, w)))
    f = font(200)
    l, t, r, b = f.getbbox(TEXT)
    # Faint on light images; a bit stronger on dark ones so it still shows.
    brightness = sum(base.convert("L").resize((64, 64)).getdata()) / (64 * 64 * 255)
    if opacity is not None:
        pass
    elif brightness > 0.92:
        opacity = OPACITY_WHITE
    elif brightness > 0.5:
        opacity = OPACITY_LIGHT
    else:
        opacity = OPACITY_DARK
    rgb = COLORS[color or "red"]
    # Transparent pixels share the text color, so resizing doesn't muddy it.
    text = Image.new("RGBA", (r - l + 20, b - t + 20), rgb + (0,))
    ImageDraw.Draw(text).text((10 - l, 10 - t), TEXT, font=f,
                              fill=rgb + (int(255 * opacity),))
    text = text.rotate(angle, expand=True, resample=Image.BICUBIC, fillcolor=rgb + (0,))
    # Scale it to fill most of the image without spilling off the edges.
    scale = min(size * w / text.width, size * h / text.height)
    text = text.resize((max(1, int(text.width * scale)), max(1, int(text.height * scale))),
                       Image.LANCZOS)
    layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    layer.alpha_composite(text, ((w - text.width) // 2, (h - text.height) // 2))
    out = Image.alpha_composite(base, layer)

    if fmt == "JPEG":
        out.convert("RGB").save(dst, "JPEG", quality=92)
    else:
        out.save(dst, fmt or "PNG")


MANIFEST = ".github/watermark/watermarked.txt"
# Optional per-image settings, one per line:  path  color  size  opacity
# e.g.  docs/images/landing-page.png  white  0.5  0.18
OVERRIDES = ".github/watermark/overrides.txt"


def overrides():
    found = {}
    if os.path.exists(OVERRIDES):
        for line in open(OVERRIDES):
            parts = line.split()
            if len(parts) == 4 and not line.startswith("#"):
                found[parts[0]] = dict(color=parts[1], size=float(parts[2]),
                                       opacity=float(parts[3]))
    return found
EXTS = (".png", ".jpg", ".jpeg", ".webp")


def fingerprint(path):
    with open(path, "rb") as fh:
        return hashlib.sha256(fh.read()).hexdigest()


def watermark_new():
    done = set()
    if os.path.exists(MANIFEST):
        done = {line.split()[0] for line in open(MANIFEST) if line.strip()}
    files = subprocess.run(["git", "ls-files", "-z"], capture_output=True,
                           text=True, check=True).stdout.split("\0")
    added = []
    special = overrides()
    for f in files:
        if f.lower().endswith(EXTS) and os.path.exists(f) and fingerprint(f) not in done:
            watermark(f, f, **special.get(f, {}))
            added.append(f"{fingerprint(f)}  {f}")
            print("watermarked", f)
    if added:
        os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
        with open(MANIFEST, "a") as fh:
            fh.write("\n".join(added) + "\n")


if __name__ == "__main__":
    if sys.argv[1] == "--new":
        watermark_new()
    else:
        for f in sys.argv[2:]:
            dst = os.path.join(sys.argv[1], os.path.basename(f))
            watermark(f, dst)
            print("watermarked", dst)
