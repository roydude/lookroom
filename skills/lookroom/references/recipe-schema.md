# Recipe v1.0

Use the full object from `lookroom catalog --kind preset --json` or `analyze` → `photos[0].starterRecipe`. Keep version, unique id, name, category, summary, reference and all parameter groups. A patch alone is insufficient for CLI apply or compare. Use `lookroom capabilities --json` for exact current limits.

| Field | Hard bounds | Agent starting bounds |
| --- | --- | --- |
| amount | 0–1.5 | 0–1 (1 means 100%) |
| light.exposure | −5…5 EV | ±1.5 |
| light.shadows, highlights | ±100 | ±60 |
| light.contrast, whites, blacks | ±100 | ±40 |
| color.temperature, tint, saturation, vibrance | ±100 | ±40 |
| hsl.<channel>.h, s, l | ±100 | ±40 |
| detail.texture, clarity, dehaze | ±100 | ±12, ±8, ±10 |
| effects.focus.amount, bokeh, focalRange | 0–100 | 26, 22, 36 |
| detail.sharpening | 0–150 | 0–40 |
| colorGrading.<wheel>.hue, sat, lum | 0–360, 0–100, ±100 | 0–360, 0–15, ±15 |
| effects.grain.amount, size, seed | 0–100, 0–100, uint32 | amount ≤40, keep seed stable |
| effects.vignette.amount, midpoint, feather | ±100, 0–100, 0–100 | amount ±40 |
| geometry.straighten | ±45° | ±5° |
| lut.intensity | 0–1 | 0–1 |
| export.quality | 1–100 | 88–92 |

HSL channels are red, orange, yellow, green, aqua, blue, purple, magenta. Wheels are shadows, midtones, highlights. Curves use luma, red, green, blue with 2–256 normalized [x,y] pairs in strictly increasing x order. Crop x, y, w, h are normalized, positive in size and fully inside the frame. Keep lut.src null unless the referenced cube is available. Export colorSpace is srgb. Leave stripGps true. A baked LUT captures pointwise color only, excluding spatial detail, crop, grain and vignette. XMP approximates supported sliders and curves.
