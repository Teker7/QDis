from PIL import Image
import os

src = r"C:\Users\levsa\.dsh\attachments\v1\objects\07\07e1c1fa5837db858b79852c89e1998da0e79d49bc828d9e47610a3b35cab09c"
im = Image.open(src).convert("RGBA")
w, h = im.size
px = im.load()

# Visible bounds: pixels with meaningful alpha (the PNG has faint alpha=1 noise).
xs0, ys0, xs1, ys1 = w, h, 0, 0
for y in range(h):
    for x in range(w):
        if px[x, y][3] > 32:
            xs0 = min(xs0, x); ys0 = min(ys0, y); xs1 = max(xs1, x + 1); ys1 = max(ys1, y + 1)
side = max(xs1 - xs0, ys1 - ys0)
cx, cy = (xs0 + xs1) // 2, (ys0 + ys1) // 2
x0, y0 = cx - side // 2, cy - side // 2
x0 = max(0, min(x0, w - side)); y0 = max(0, min(y0, h - side))
im = im.crop((x0, y0, x0 + side, y0 + side))
px = im.load()
sw, sh = im.size
for y in range(sh):
    for x in range(sw):
        r, g, b, a = px[x, y]
        if a <= 8:
            px[x, y] = (0, 0, 0, 0)
print("logo square", side, "from", (x0, y0))

os.makedirs("icons", exist_ok=True)
im.resize((256, 256), Image.LANCZOS).save("icons/logo.png")
for size in (16, 32, 48, 128):
    im.resize((size, size), Image.LANCZOS).save(f"icons/icon{size}.png")
print("saved icons")
