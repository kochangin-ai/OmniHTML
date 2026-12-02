# Turns the frames record.ts took into the README's GIFs, in .github/assets/.
# Run: python scripts/readme/gif.py [scene ...]
import json
import sys
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[2]
FRAMES = ROOT / '.e2e' / 'readme'
OUT = ROOT / '.github' / 'assets'
WIDTH = 960
FPS = 10
HOLD_END_MS = 1600


def frames_of(scene: str) -> list[tuple[Image.Image, float]]:
    """The scene at a steady rate: at each tick, the last frame taken by then; repeats merged."""
    folder = FRAMES / scene
    times = json.loads((folder / 'times.json').read_text())
    files = sorted(folder.glob('*.png'))
    step = 1000 / FPS
    picked: list[list] = []
    i, t = 0, 0.0
    while t <= times[-1]:
        while i + 1 < len(times) and times[i + 1] <= t:
            i += 1
        if picked and picked[-1][0] == i:
            picked[-1][1] += step
        else:
            picked.append([i, step])
        t += step
    out: list[tuple[Image.Image, float]] = []
    for index, ms in picked:
        im = Image.open(files[index]).convert('RGB')
        im = im.resize((WIDTH, round(im.height * WIDTH / im.width)), Image.LANCZOS)
        # A frame like the one before (nothing moved): longer, not another.
        if out and ImageChops.difference(out[-1][0], im).getbbox() is None:
            out[-1] = (out[-1][0], out[-1][1] + ms)
        else:
            out.append((im, ms))
    out[-1] = (out[-1][0], out[-1][1] + HOLD_END_MS)
    return out


def build(scene: str) -> None:
    frames = frames_of(scene)
    # One palette for all, from a spread of frames, so colors do not flicker between them.
    sample_frames = [im for im, _ in frames[:: max(1, len(frames) // 10)]]
    sample = Image.new('RGB', (WIDTH, sum(im.height for im in sample_frames)))
    y = 0
    for im in sample_frames:
        sample.paste(im, (0, y))
        y += im.height
    palette = sample.quantize(colors=255, method=Image.Quantize.MEDIANCUT)
    quantized = [im.quantize(palette=palette, dither=Image.Dither.NONE) for im, _ in frames]
    OUT.mkdir(parents=True, exist_ok=True)
    target = OUT / f'{scene}.gif'
    quantized[0].save(target, save_all=True, append_images=quantized[1:], duration=[round(ms) for _, ms in frames], loop=0, optimize=False)
    print(f'{scene}.gif: {len(frames)} frames, {target.stat().st_size / 1024:.0f} KB')


if __name__ == '__main__':
    scenes = sys.argv[1:] or sorted(p.name for p in FRAMES.iterdir() if (p / 'times.json').exists())
    for name in scenes:
        build(name)
