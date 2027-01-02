"""Rebuild MaxWear's transparent plates with Pillow, NumPy and SciPy."""
import argparse
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage as ndi

ROOT = Path(__file__).resolve().parents[1]
# Grid stops are measured in the white gutters, not on a mathematically exact
# midline (the long coat and first two pairs of trousers cross that line).
# Each item has a rig width and shoulder/waist offset from its cropped top.
SHEETS = [
    ('sheet1_innerwear_2x2', 2, .5, [
        ('tee_short', 132, .10), ('tee_long', 130, .10),
        ('turtleneck', 120, .15), ('shirt', 128, .12)]),
    ('sheet2_midlayer_2x2', 2, .5, [
        ('knit_crew', 136, .10), ('cardigan_v', 136, .10),
        ('hoodie', 142, .16), ('vest', 94, .09)]),
    ('sheet3_outerwear_open_2x2', 2, .535, [
        ('blazer', 145, .115), ('trench_coat', 153, .11),
        ('puffer', 162, .135), ('short_jacket', 154, .13)]),
    ('sheet4_bottoms_2x3', 3, .53, [
        ('cargo_pants', 82, 0), ('wide_pants', 91, 0), ('shorts', 90, 0),
        ('straight_skirt', 79, 0), ('pleated_skirt', 104, 0), ('classic_skirt', 104, 0)]),
    ('sheet5_tailored_and_slim_trousers_1x2', 2, 1, [
        ('straight_pants', 75, 0), ('slim_pants', 70, 0)]),
    ('sheet6_camisole_tank_dress_polo_2x2', 2, .5, [
        ('camisole', 84, .07), ('tank_top', 88, .08),
        ('dress_a_line', 126, .055), ('polo_top', 132, .11)]),
]


def cut(cell, coat):
    rgb = np.asarray(cell.convert('RGB'))
    white = (rgb.min(2) >= 247) & (np.ptp(rgb, axis=2) <= 7)
    seeds = np.zeros_like(white)
    seeds[[0, -1], :] = seeds[:, [0, -1]] = True
    if coat:
        # Use the garment centre, since the art is offset within the grid.
        y, x = np.where(rgb.min(2) < 200)
        cx = (x.min() + x.max()) // 2
        h = y.max() - y.min()
        seeds[y.min()+h//4:y.min()+int(.98*h), cx-1:cx+2] = True
    bg = ndi.binary_propagation(seeds & white, mask=white)
    # Only feather the two-pixel rim. Decontaminate the white matte before
    # resampling in premultiplied space to avoid a pale fringe on dark coats.
    rim = ndi.binary_dilation(bg, iterations=2) & ~bg
    alpha = np.where(rim, np.clip((250. - rgb.min(2))/70, 0, 1), (~bg).astype(float))
    clean = 255 - (255. - rgb) / np.maximum(.01, alpha[..., None])
    rgba = np.dstack((np.clip(clean, 0, 255), alpha * 255)).astype('uint8')
    image = Image.fromarray(rgba)
    image = image.crop(image.getbbox())
    if coat:
        a = np.array(image)[:, :, 3]
        assert (a[image.height//4:, image.width//2] == 0).mean() > .90
    return image


def main(folder):
    out = ROOT / 'public/pencils'
    out.mkdir(parents=True, exist_ok=True)
    entries = []
    total = 0
    for sheet, cols, split, specs in SHEETS:
        with Image.open(folder / (sheet + '.jpg')) as source:
            w, h = source.size
            for index, (name, rig, offset) in enumerate(specs):
                row, col = divmod(index, cols)
                box = (w*col//cols, round(split*h) if row else 0,
                       w*(col+1)//cols, h if row else round(split*h))
                img = cut(source.crop(box), sheet.startswith('sheet3'))
                width = 360 if offset else 320
                height = round(img.height * width / img.width)
                target = out / (name + '.webp')
                img.resize((width, height), Image.Resampling.LANCZOS).save(
                    target, quality=86, method=6)
                total += target.stat().st_size
                entries.append(f'  {name}: {{ width: {width}, height: {height}, '
                               f'rigWidth: {rig}, anchorY: {offset} }},')
    assert len(entries) == 24 and total <= 850_000, total
    manifest = ROOT / 'src/components/pencilSpriteManifest.ts'
    template = Path(__file__).with_name('pencilSpriteManifest.template')
    manifest.write_text(template.read_text(encoding='utf8').replace(
        '// SPRITES', '\n'.join(entries)), encoding='utf8', newline='\n')
    print(f'{len(entries)} sprites, {total:,} bytes')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sheets-dir', required=True, type=Path)
    main(parser.parse_args().sheets_dir)
