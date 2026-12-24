"""
Pack each Rocketbox avatar's three colour textures into ONE atlas.

    python tools/people/textures.py

Reads   assets-src/rocketbox/avatars/<Name>/*_{body,head,opacity}_color.tga
Writes  public/people/<id>.webp

One atlas per person means one material and one draw call per person type.
The layout here MUST match `ATLAS` in tools/people/convert.mjs, which rewrites
the mesh UVs to point into it:

    +----------------+--------+
    |                |  head  |   1536 x 1024
    |      body      +--------+   body    1024 x 1024 at (0, 0)
    |                |  hair  |   head     512 x  512 at (1024, 0)
    +----------------+--------+   opacity  512 x  512 at (1024, 512)

Body and head are opaque (alpha 255). The opacity tile carries the hair cards
with their own alpha, which the material cuts out with an alpha test.

The source textures are 2048 px. A festival-goer is seen from two metres at
the closest, where a 1024 px body is already more than the screen can show.
"""

import glob
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
SRC = os.path.join(ROOT, 'assets-src', 'rocketbox', 'avatars')
OUT = os.path.join(ROOT, 'public', 'people')

# `--plain` writes the textures exactly as scanned, for comparison.
RETONE = '--plain' not in sys.argv

ATLAS = (1536, 1024)
TILES = {
    'body': (0, 0, 1024, 1024),
    'head': (1024, 0, 512, 512),
    'opacity': (1024, 512, 512, 512),
}


# ---------------------------------------------------------------------------
# A Kerala crowd.
#
# Rocketbox was scanned in Europe: most of its people are pale and several are
# fair-haired. This is a festival in Kochi, so skin is re-toned to the range a
# South Indian crowd really spans (wheatish to deep brown) and light hair cards
# are taken to black-brown. (Figures whose fair hair is painted onto the head
# itself are simply not used: see the list in assets-src/rocketbox/fetch.sh.)
# Nothing is repainted: every pixel keeps its own shading,
# pores, creases and highlights and is only shifted in tone, which is why the
# faces still read as photographs afterwards.
#
# How skin is found: each figure's own skin colour is measured from the middle
# of the face, and a pixel counts as skin by how close its CHROMA (the colour
# with brightness taken out) is to that. Shaded and lit skin share a chroma, so
# one measurement covers the whole body; cloth of another colour does not.
# ---------------------------------------------------------------------------

# Target tones, sRGB. One per figure, assigned in order, so the crowd spans the
# range rather than everyone landing on the same brown.
SKIN_TARGETS = [
    (183, 138, 98),   # wheatish
    (169, 116, 79),   # medium brown
    (150, 96, 63),    # brown
    (176, 130, 94),   # light brown
    (132, 84, 56),    # deep brown
    (176, 126, 88),
    (160, 106, 70),
]

# Chroma distance (Cb/Cr units) at which a pixel stops counting as skin.
SKIN_REACH = 15.0
# Hair lighter than this (mean luma of the opaque hair texels) is darkened.
LIGHT_HAIR = 62.0
HAIR_TARGET = 30.0


def to_ycc(rgb: np.ndarray):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    y = 0.299 * r + 0.587 * g + 0.114 * b
    cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b
    cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b
    return y, cb, cr


def face_reference(head: np.ndarray):
    """
    The figure's own skin colour, measured from its head texture.

    The face is not in the same place in every head's UV layout, so this does
    not sample a fixed patch. It takes every texel whose chroma falls in the
    broad band all human skin occupies and that is reasonably lit, and returns
    their median: the face, ears and neck dominate a head texture, so the median
    of that band is the skin and not a lip or a shadow.
    """
    rgb = head[..., :3]
    y, cb, cr = to_ycc(rgb)
    band = (cr > 136) & (cr < 175) & (cb > 85) & (cb < 127) & (y > 55) & (y < 245)
    # Skin always has green above blue and well above half the red; maroon or
    # wine cloth (a headscarf, a collar) shares the chroma band but not this.
    band &= (rgb[..., 1] > rgb[..., 2]) & (rgb[..., 1] > 0.5 * rgb[..., 0])
    if int(band.sum()) < 2000:
        h, w, _ = head.shape
        patch = rgb[int(h * 0.13):int(h * 0.27), int(w * 0.40):int(w * 0.60)]
        return np.median(patch.reshape(-1, 3), axis=0)
    return np.median(rgb[band], axis=0)


def skin_mask(rgb: np.ndarray, reference: np.ndarray) -> np.ndarray:
    y, cb, cr = to_ycc(rgb)
    _, cb0, cr0 = to_ycc(reference.reshape(1, 1, 3))
    distance = np.sqrt((cb - cb0) ** 2 + (cr - cr0) ** 2)
    mask = np.clip(1.0 - distance / SKIN_REACH, 0.0, 1.0)
    mask = mask * mask * (3 - 2 * mask)
    # Near-black and near-white pixels have no reliable chroma.
    mask *= np.clip((y - 28) / 30, 0, 1) * np.clip((250 - y) / 20, 0, 1)
    return mask


def retone(tile: Image.Image, reference: np.ndarray, target) -> Image.Image:
    data = np.asarray(tile.convert('RGBA')).astype(np.float32)
    rgb = data[..., :3]
    mask = skin_mask(rgb, reference)[..., None]
    gain = np.asarray(target, dtype=np.float32) / np.maximum(reference, 1.0)
    # Never brighten: a pale figure is darkened to its tone, a figure that is
    # already as dark as its target is left alone.
    gain = np.minimum(gain, 1.0)
    data[..., :3] = rgb * (1 - mask) + rgb * gain * mask
    return Image.fromarray(np.clip(data, 0, 255).astype(np.uint8), 'RGBA')


def darken_hair(tile: Image.Image) -> Image.Image:
    data = np.asarray(tile.convert('RGBA')).astype(np.float32)
    alpha = data[..., 3]
    opaque = alpha > 128
    if not opaque.any():
        return tile
    luma = to_ycc(data[..., :3])[0]
    mean = float(luma[opaque].mean())
    if mean <= LIGHT_HAIR:
        return tile
    gain = HAIR_TARGET / mean
    # Pull the colour towards a neutral dark brown as it darkens, so blond does
    # not become dark yellow.
    grey = luma[..., None] * gain
    brown = grey * np.asarray([1.08, 0.96, 0.86], dtype=np.float32)
    data[..., :3] = data[..., :3] * gain * 0.35 + brown * 0.65
    return Image.fromarray(np.clip(data, 0, 255).astype(np.uint8), 'RGBA')


def avatar_id(name: str) -> str:
    return name.lower().replace('_adult_', '_').replace('_', '-')


def find(folder: str, kind: str):
    hits = glob.glob(os.path.join(folder, f'*_{kind}_color.tga'))
    return hits[0] if hits else None


def build(name: str, order: int) -> None:
    folder = os.path.join(SRC, name)
    atlas = Image.new('RGBA', ATLAS, (0, 0, 0, 0))
    tiles = {}
    for kind, (x, y, w, h) in TILES.items():
        path = find(folder, kind)
        if path is None:
            if kind == 'opacity':
                continue  # a few figures have no hair cards
            raise SystemExit(f'{name}: missing {kind} texture')
        tile = Image.open(path)
        if kind == 'opacity':
            tile = tile.convert('RGBA')
        else:
            tile = tile.convert('RGB').convert('RGBA')
        tiles[kind] = tile.resize((w, h), Image.LANCZOS)

    reference = face_reference(np.asarray(tiles['head']).astype(np.float32))
    target = SKIN_TARGETS[order % len(SKIN_TARGETS)]
    if RETONE:
        tiles['head'] = retone(tiles['head'], reference, target)
        tiles['body'] = retone(tiles['body'], reference, target)
        if 'opacity' in tiles:
            tiles['opacity'] = darken_hair(tiles['opacity'])

    for kind, tile in tiles.items():
        x, y, _, _ = TILES[kind]
        atlas.paste(tile, (x, y))
    out = os.path.join(OUT, f'{avatar_id(name)}.webp')
    atlas.save(out, 'WEBP', quality=86, method=6)
    ref = '#%02x%02x%02x' % tuple(int(v) for v in reference)
    to = '#%02x%02x%02x' % target
    print(f'{avatar_id(name):18s} {os.path.getsize(out) / 1024:6.0f} kB   skin {ref} -> {to}')


def main() -> None:
    os.makedirs(OUT, exist_ok=True)
    names = sorted(
        n for n in os.listdir(SRC) if os.path.isfile(os.path.join(SRC, n, f'{n}.fbx'))
    )
    only = [a for a in sys.argv[1:] if not a.startswith('--')]
    for order, name in enumerate(names):
        if only and name not in only:
            continue
        build(name, order)


if __name__ == '__main__':
    main()
