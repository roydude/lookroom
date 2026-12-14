export const scenes = ['cafe', 'food', 'backlit', 'night', 'landscape'] as const;
export function fixture(scene: (typeof scenes)[number], width = 128, height = 88) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    const x = ((i / 4) % width) / width,
      y = Math.floor(i / 4 / width) / height;
    const plate = ((x - 0.49) * 2.6) ** 2 + ((y - 0.62) * 4) ** 2;
    const light = 0.65 + 0.35 * x,
      texture = 6 * Math.sin(i * 7.81) + 3 * Math.cos(x * 182);
    const head = ((x - 0.48) * 8) ** 2 + ((y - 0.39) * 5) ** 2 < 1;
    const sign = y > 0.22 && y < 0.32 && Math.sin(48 * x) > 0.45;
    const hill = y > 0.48 + 0.08 * Math.sin(11 * x);
    let rgb: number[];
    switch (scene) {
      case 'cafe':
        rgb =
          plate < 0.4
            ? [97, 59, 28]
            : plate < 1
              ? [255, 236, 180]
              : y < 0.3
                ? [255, 222, 154]
                : [202, 161, 86];
        break;
      case 'food':
        rgb =
          plate < 0.79
            ? Math.sin(x * 32 + y * 58) > 0.84
              ? [96, 122, 38]
              : [232, 80 + 76 * y, 42]
            : plate < 1
              ? [251, 245, 220]
              : [114, 70, 35];
        break;
      case 'backlit':
        rgb = head || (y > 0.53 && Math.abs(x - 0.48) < 0.23) ? [67, 45, 38] : [255, 250, 229];
        break;
      case 'night':
        rgb = sign
          ? [400, 350, 260]
          : Math.cos(x * 100) > 0.8 && Math.sin(62 * y) > 0.6
            ? [216, 132, 58]
            : [10, 19, 41];
        break;
      case 'landscape':
        rgb = hill ? [47 + 70 * y, 159, 56] : [58 + 235 * y, 161 + 119 * y, 255];
        break;
    }
    for (let k = 0; k < 3; k++) data[i + k] = rgb[k] * light + texture;
    data[i + 3] = 255;
  }
  return { data, width, height };
}
