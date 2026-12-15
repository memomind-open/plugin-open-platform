"""Convert the original LVGL desktop PNG arrays to bounded G4 LZ assets.

Usage: py tools/import_artwork.py PATH/TO/lvgl-3d-preview
Requires Pillow only when regenerating; generated assets are self-contained.
"""
import argparse
import hashlib
import io
from pathlib import Path
import re
from PIL import Image

NAMES = ('news', 'microphone', 'navigation', 'words', 'translation', 'music')
SIZE = 96

def arrays(path):
    text = path.read_text(encoding='utf-8')
    return {name: bytes(int(x, 16) for x in re.findall(r'0x([0-9a-fA-F]{2})', data))
            for name, data in re.findall(r'static const uint8_t (\w+)\[\] = \{(.*?)\};', text, re.S)}

def pack(image):
    image = image.convert('RGBA').resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    shades = [(g * a * 15 + 32512) // 65025 for r, g, b, a in image.getdata()]
    return bytes((shades[i] << 4) | shades[i+1] for i in range(0, len(shades), 2))

def compress(data):
    # Literal: tag 0..127, then tag+1 bytes. Match: tag 128..255,
    # then little-endian distance; copy (tag&127)+3 bytes with overlap.
    out, literals, seen = bytearray(), bytearray(), {}
    def flush():
        if literals:
            out.append(len(literals)-1)
            out.extend(literals)
            literals.clear()
    pos = 0
    while pos < len(data):
        key = data[pos:pos+3]
        length, distance = 0, 0
        for previous in reversed(seen.get(key, [])[-64:]):
            n = 3
            while n < min(130, len(data)-pos) and data[previous+n] == data[pos+n]:
                n += 1
            if n > length:
                length, distance = n, pos-previous
        count = length if length >= 3 and pos+3 <= len(data) else 1
        if count > 1:
            flush()
            out.extend((128+count-3, distance&255, distance>>8))
        else:
            literals.append(data[pos])
            if len(literals) == 128:
                flush()
        for index in range(pos, pos+count):
            seen.setdefault(data[index:index+3], []).append(index)
        pos += count
    flush()
    return out


def checksum(data):
    value = 2166136261
    for byte in data:
        value = ((value ^ byte)*16777619) & 0xffffffff
    return value

def outline(data):
    def solid(x, y):
        if not (0 <= x < SIZE and 0 <= y < SIZE):
            return 0
        byte = data[y*(SIZE//2)+x//2]
        return int(((byte & 15) if x&1 else byte>>4) >= 2)
    result = []
    for axis in range(2):
        for row in range(SIZE+1):
            run, direction = -1, 0
            for col in range(SIZE+1):
                before = solid(row-1,col) if axis else solid(col,row-1)
                after = solid(row,col) if axis else solid(col,row)
                edge = after-before
                if edge == direction:
                    continue
                if direction:
                    result.append((row,run,row,col,6 if direction>0 else 4) if axis
                                  else (run,row,col,row,7 if direction>0 else 3))
                run, direction = col, edge
    return result

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    args = parser.parse_args()
    front = arrays(args.source / 'src/artwork.c')
    output = Path(__file__).resolve().parents[1] / 'spatial_assets.h'
    offsets, data, checksums = [0], bytearray(), []
    edges, edge_offsets = [], [0]
    for name in NAMES:
        packed = pack(Image.open(io.BytesIO(front[f'{name}_png'])))
        data.extend(compress(packed))
        checksums.append(checksum(packed))
        offsets.append(len(data))
        edges.extend(outline(packed))
        edge_offsets.append(len(edges))
    lines = ['/* Generated from the desktop spatial preview; do not edit by hand. */',
             '#ifndef SPATIAL_ASSETS_H', '#define SPATIAL_ASSETS_H',
             '#include <stdint.h>', '#define SPATIAL_ART_SIZE 96',
             '#define SPATIAL_TEXTURE_COUNT 6',
             'static const uint32_t spatial_offsets[7] = {',
             ','.join(map(str, offsets)) + '};',
             'static const uint8_t spatial_art[] = {']
    lines += [','.join(f'0x{x:02x}' for x in data[i:i+24]) + ',' for i in range(0, len(data), 24)]
    lines += ['};', 'static const uint16_t spatial_edge_offsets[7] = {',
              ','.join(map(str,edge_offsets))+'};',
              'static const uint8_t spatial_edges[][5] = {']
    lines += ['{'+','.join(map(str,edge))+'},' for edge in edges]
    lines += ['};', '#ifdef SPATIAL_TEST_CHECKSUMS',
              'static const uint32_t spatial_checksums[6] = {',
              ','.join(str(n)+'U' for n in checksums)+'};', '#endif', '#endif', '']
    output.write_text('\n'.join(lines), encoding='utf-8')
    print(f'{len(data)} LZ bytes, 6 front textures at {SIZE}x{SIZE}')
    print('asset sha256:', hashlib.sha256(data).hexdigest())

if __name__ == '__main__':
    main()
