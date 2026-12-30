from PIL import Image
import numpy as np
import os

srcs = {
    "poop": r"C:\Users\levsa\.dsh\attachments\v1\objects\94\949d37aa27a1c8400f56b5cd98ae7da29c4310e3914efa25da4d7f902944b6a1",
    "none": r"C:\Users\levsa\.dsh\attachments\v1\objects\34\3433378a8446c251deb3f52eb0301e534072d1940ba4b018f5630ff1fa1cf30c",
}
# alpha thresholds: (low, high) — below low -> transparent, above high -> opaque.
ramps = {"poop": (30.0, 110.0), "none": (90.0, 190.0)}
os.makedirs("icons", exist_ok=True)

for name, path in srcs.items():
    im = Image.open(path).convert("RGBA")
    arr = np.asarray(im).astype(np.float32)
    src_a = arr[:, :, 3]
    lo, hi = ramps[name]
    alpha = np.clip((src_a - lo) / (hi - lo), 0.0, 1.0)
    rgb = np.clip(arr[:, :, :3], 0, 255)
    rgba = np.dstack([rgb, alpha * 255.0]).astype(np.uint8)
    rgba[alpha <= 0.004] = (0, 0, 0, 0)
    out = Image.fromarray(rgba, "RGBA")
    bbox = out.getbbox()
    out = out.crop(bbox)
    side = max(out.size)
    canvas = Image.new("RGBA", (side, side), (0, 0, 0, 0))
    canvas.paste(out, ((side - out.size[0]) // 2, (side - out.size[1]) // 2))
    canvas = canvas.resize((96, 96), Image.LANCZOS)
    canvas.save(f"icons/card-{name}.png")
    print(name, "bbox", bbox, "crop", out.size)
