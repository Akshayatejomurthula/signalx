"""Generate the SignalX traffic-light icons using only the Python standard library."""
from pathlib import Path
import struct
import zlib

OUT = Path(__file__).resolve().parents[1] / "public" / "icons"


def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xffffffff)


def rounded(x, y, left, top, right, bottom, radius):
    dx = max(left + radius - x, 0, x - (right - radius))
    dy = max(top + radius - y, 0, y - (bottom - radius))
    return dx * dx + dy * dy <= radius * radius


def pixel(x, y):
    color = (16, 30, 50)
    if rounded(x, y, .22, .14, .78, .86, .12):
        color = (8, 127, 131)
    if rounded(x, y, .29, .20, .71, .80, .09):
        color = (24, 48, 63)
    for cy, rgb in ((.32, (247, 104, 101)), (.50, (250, 190, 75)), (.68, (61, 210, 155))):
        distance = ((x - .5) ** 2 + (y - cy) ** 2) ** .5
        if distance < .075:
            color = rgb
    return color


def write_icon(name, size):
    rows = bytearray()
    for y in range(size):
        rows.append(0)
        for x in range(size):
            rows.extend(pixel((x + .5) / size, (y + .5) / size))
    header = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(rows, 9)) + chunk(b"IEND", b"")
    (OUT / name).write_bytes(data)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    for filename, dimension in (("signalx-192.png", 192), ("signalx-512.png", 512), ("signalx-maskable.png", 512)):
        write_icon(filename, dimension)
