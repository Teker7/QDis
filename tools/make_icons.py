"""Generates the extension icons (icons/icon16.png ... icon128.png).

Usage:  python tools/make_icons.py
Requires Pillow (pip install pillow). On Windows the Segoe UI Emoji font is
used for the thumbs-down glyph; on other systems the script falls back to a
simple white arrow if no emoji font is available.
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "icons"

SIZE = 512
EMOJI_FONT_CANDIDATES = [
    r"C:\Windows\Fonts\seguiemj.ttf",
    "/usr/share/fonts/truetype/noto/NotoColorEmoji.ttf",
    "/System/Library/Fonts/Apple Color Emoji.ttc",
]


def build_icon() -> tuple[Image.Image, str]:
    image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    # Red rounded square, like YouTube's brand color.
    draw.rounded_rectangle(
        [0, 0, SIZE - 1, SIZE - 1], radius=int(SIZE * 0.22), fill=(255, 0, 0, 255)
    )

    # White thumbs-down glyph.
    font = None
    for candidate in EMOJI_FONT_CANDIDATES:
        try:
            font = ImageFont.truetype(candidate, int(SIZE * 0.62))
            break
        except OSError:
            continue

    if font is not None:
        text = "\U0001f44e"  # 👎
        bbox = draw.textbbox((0, 0), text, font=font, embedded_color=True)
        width = bbox[2] - bbox[0]
        height = bbox[3] - bbox[1]
        x = (SIZE - width) / 2 - bbox[0]
        y = (SIZE - height) / 2 - bbox[1] - int(SIZE * 0.01)
        draw.text((x, y), text, font=font, embedded_color=True)
        if width > 0 and height > 0:
            return image, "emoji"

    # Fallback: simple white down arrow.
    image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle(
        [0, 0, SIZE - 1, SIZE - 1], radius=int(SIZE * 0.22), fill=(255, 0, 0, 255)
    )
    cx = SIZE // 2
    draw.polygon(
        [(cx - 120, 150), (cx + 120, 150), (cx, 380)], fill=(255, 255, 255, 255)
    )
    draw.rectangle([cx - 40, 110, cx + 40, 160], fill=(255, 255, 255, 255))
    return image, "arrow"


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    image, mode = build_icon()
    base = image.resize((128, 128), Image.LANCZOS)
    for size in (16, 32, 48, 128):
        base.resize((size, size), Image.LANCZOS).save(OUT_DIR / f"icon{size}.png")
    print(f"icons written to {OUT_DIR} (mode: {mode})")


if __name__ == "__main__":
    main()
