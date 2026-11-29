# Shared helpers for the QAX-1 headless DCC checks: CLI parsing for the
# `--`-separated Blender/mayapy argument lists, the asymmetric-UV fixture's
# geometry-anchored orientation check, and a pure-Python PNG reader (mayapy has
# no third-party modules; Blender reads pixels through its own image API).
#
# The fixture (test-assets/fixtures/uv-orientation-cube.glb) carries a 64x64
# asymmetric texture and a 24-vertex cube — six quads with UVs
# (0,0),(1,0),(1,1),(0,1) each. See PLUS_X_FACE_COLOURS for how the marked
# quadrants are tied to geometry rather than to UV values.
import struct
import zlib

# The texture paints magenta at the image top-left, green top-right, blue
# bottom-left, yellow bottom-right. UV values alone cannot prove orientation
# (the unit square maps onto itself under a V flip), so the check anchors on
# GEOMETRY: the fixture's +X face carries source UVs (0,0),(1,0),(1,1),(0,1), so
# after a correct export each of its four corners samples a marked quadrant.
# Keyed by the sign of (x, y, z) about the face's own centre, which makes the
# check scale- and translation-independent.
PLUS_X_FACE_COLOURS = {
    (1, -1, -1): "magenta",
    (1, 1, -1): "green",
    (1, 1, 1): "yellow",
    (1, -1, 1): "blue",
}

CHANNELS_BY_COLOR_TYPE = {0: 1, 2: 3, 4: 2, 6: 4}

MIRROR_FAIL = (
    "PIXEL-SAMPLE FAIL: texture is VERTICALLY MIRRORED - the +X face's (x max, y min, "
    "z min) corner samples the blue quadrant instead of the magenta mark; the export did "
    "not apply v' = 1 - v for a top-origin (flipY === false) texture"
)


def parse_args(argv, value_flags):
    """Parses `--flag value` / `--flag` arguments into (positional, lookup)."""
    values = {}
    positional = []
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg in value_flags:
            if index + 1 < len(argv):
                values[arg] = argv[index + 1]
            index += 2
            continue
        if arg.startswith("--"):
            values[arg] = True
            index += 1
            continue
        positional.append(arg)
        index += 1

    def lookup(flag):
        return values.get(flag)

    return positional, lookup


def as_int(lookup, flag):
    value = lookup(flag)
    return None if value is None else int(value)


def classify(r, g, b):
    """Quadrant colour from a sampled pixel. Channel dominance, so it holds for
    both the sRGB-encoded and the linearized values different readers return."""
    if r > 0.4 and b > 0.4 and g < 0.3:
        return "magenta"
    if g > 0.4 and r < 0.3 and b < 0.3:
        return "green"
    if b > 0.4 and r < 0.3 and g < 0.3:
        return "blue"
    if r > 0.4 and g > 0.4 and b < 0.3:
        return "yellow"
    return "gray(%.2f,%.2f,%.2f)" % (r, g, b)


def read_png(path):
    """Minimal PNG reader (8-bit gray/RGB/GA/RGBA), unfiltering all five filter
    types. Returns (width, height, channels, rows) with row 0 = image top."""
    with open(path, "rb") as handle:
        data = handle.read()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("not a PNG: %s" % path)
    pos = 8
    width = height = depth = color_type = None
    idat = b""
    while pos + 12 <= len(data):
        length = struct.unpack(">I", data[pos:pos + 4])[0]
        chunk_type = data[pos + 4:pos + 8]
        payload = data[pos + 8:pos + 8 + length]
        if chunk_type == b"IHDR":
            width, height, depth, color_type = struct.unpack(">IIBB", payload[:10])
        elif chunk_type == b"IDAT":
            idat += payload
        elif chunk_type == b"IEND":
            break
        pos += 12 + length
    if depth != 8 or color_type not in CHANNELS_BY_COLOR_TYPE:
        raise ValueError("unsupported PNG depth/color type %s/%s" % (depth, color_type))

    channels = CHANNELS_BY_COLOR_TYPE[color_type]
    raw = zlib.decompress(idat)
    stride = width * channels
    rows = []
    previous = bytearray(stride)
    offset = 0
    for _ in range(height):
        filter_type = raw[offset]
        offset += 1
        line = bytearray(raw[offset:offset + stride])
        offset += stride
        if filter_type == 1:
            for x in range(channels, stride):
                line[x] = (line[x] + line[x - channels]) & 0xFF
        elif filter_type == 2:
            for x in range(stride):
                line[x] = (line[x] + previous[x]) & 0xFF
        elif filter_type == 3:
            for x in range(stride):
                left = line[x - channels] if x >= channels else 0
                line[x] = (line[x] + ((left + previous[x]) >> 1)) & 0xFF
        elif filter_type == 4:
            for x in range(stride):
                left = line[x - channels] if x >= channels else 0
                up = previous[x]
                up_left = previous[x - channels] if x >= channels else 0
                pa, pb, pc = abs(up - up_left), abs(left - up_left), abs(left + up - 2 * up_left)
                predictor = left if (pa <= pb and pa <= pc) else (up if pb <= pc else up_left)
                line[x] = (line[x] + predictor) & 0xFF
        rows.append(line)
        previous = line
    return width, height, channels, rows


def sample_png(png, u, v):
    """Pixel at a bottom-origin UV from `read_png`'s top-down rows."""
    width, height, channels, rows = png
    x = min(width - 1, max(0, int(u * width)))
    y = min(height - 1, max(0, int((1.0 - v) * height)))
    row = rows[y]
    if channels >= 3:
        r, g, b = row[x * channels], row[x * channels + 1], row[x * channels + 2]
    else:
        r = g = b = row[x * channels]
    return r / 255.0, g / 255.0, b / 255.0


def plus_x_face_loops(polygons):
    """Every loop of the polygons facing +X, from `(normal_x, [(x, y, z, u, v), ...])`
    pairs. The fixture's +X quad is the only +X-facing surface in the imported
    frame (the importers keep mesh-local coordinates as authored), and it may
    arrive triangulated, so all +X polygons contribute."""
    loops = []
    found = False
    for normal_x, polygon_loops in polygons:
        if normal_x > 0.9:
            found = True
            loops.extend(polygon_loops)
    return loops if found else None


def check_plus_x_face(loops, sample, failures, label="PIXEL-SAMPLE"):
    """Geometry-anchored orientation check.

    `loops` are `(x, y, z, u, v)` for the fixture's +X face (x is the largest
    coordinate on all of them, so a corner's octant is the sign of y and z about
    the face centre). `sample(u, v)` returns a pixel's (r, g, b) for a
    bottom-origin UV. A correct export lands each corner on its marked quadrant;
    a forgotten `v' = 1 - v` swaps the magenta and blue rows.
    """
    loops = list(loops)
    if not loops:
        failures.append("pixel sample: no polygons face +X")
        return

    centre = [sum(loop[axis] for loop in loops) / float(len(loops)) for axis in range(3)]
    by_corner = {}
    for x, y, z, u, v in loops:
        corner = (1 if x >= centre[0] else -1, 1 if y >= centre[1] else -1, 1 if z >= centre[2] else -1)
        existing = by_corner.setdefault(corner, (u, v))
        if abs(existing[0] - u) > 1e-4 or abs(existing[1] - v) > 1e-4:
            failures.append("pixel sample: corner(%+d,%+d,%+d) carries inconsistent UVs "
                            "(%s vs (%f,%f))" % (corner[0], corner[1], corner[2], existing, u, v))

    missing = [corner for corner in PLUS_X_FACE_COLOURS if corner not in by_corner]
    if missing:
        failures.append("pixel sample: the +X face is missing corners %s (found %s)"
                        % (missing, sorted(by_corner)))
        return

    observed = {}
    for corner in sorted(by_corner):
        u, v = by_corner[corner]
        r, g, b = sample(u, v)
        observed[corner] = classify(r, g, b)
        print("  corner(%+d,%+d,%+d) uv(%.4f,%.4f) rgb(%.3f,%.3f,%.3f) %s"
              % (corner[0], corner[1], corner[2], u, v, r, g, b, observed[corner]))

    wrong = [(corner, expected, observed[corner]) for corner, expected in PLUS_X_FACE_COLOURS.items()
             if observed[corner] != expected]
    if not wrong:
        print("%s OK: the +X face's corners land on their marked quadrants" % label)
        return
    if observed.get((1, -1, -1)) == "blue" and observed.get((1, -1, 1)) == "magenta":
        failures.append(MIRROR_FAIL)
    for corner, expected, got in wrong:
        failures.append("pixel sample at corner(%+d,%+d,%+d): expected %s, got %s"
                        % (corner[0], corner[1], corner[2], expected, got))
