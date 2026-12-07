"""12 battle-weapon models (build123d, cm; editor axes: Y up, front = -X, floor y = 0).

Run: robot/.venv/Scripts/python.exe robot/weapons/cad.py
"""
import json
from math import cos, pi, radians, sin
from pathlib import Path

from build123d import Box, BuildSketch, Cone, Cylinder, Plane, Polygon, Pos, Rot, Torus, extrude

HERE = Path(__file__).resolve().parent
STEEL, DARK, BLACK, RED, GOLD, TEAL, BLUE = "#c3cad3", "#59616c", "#30343b", "#b3202c", "#b8913f", "#2f8f8a", "#2f5d9e"


# ---------------- helpers ----------------
def side(points, z0, z1):
    """Outline in the side view (x, y), solid between z0 and z1."""
    with BuildSketch(Plane.XY) as sk:
        Polygon(*points, align=None)
    return Pos(0, 0, z0) * extrude(sk.sketch, z1 - z0)


def top(points, y0, y1):
    """Outline in the top view (x, z), solid between heights y0 and y1."""
    return Pos(0, y1, 0) * (Rot(90, 0, 0) * side(points, 0, y1 - y0))


def box(x, y, z, sx, sy, sz):
    return Pos(x, y, z) * Box(sx, sy, sz)


def cylx(x, y, z, r, length):
    return Pos(x, y, z) * (Rot(0, 90, 0) * Cylinder(r, length))


def cyly(x, y, z, r, length):
    return Pos(x, y, z) * (Rot(90, 0, 0) * Cylinder(r, length))


def cylz(x, y, z, r, length):
    return Pos(x, y, z) * Cylinder(r, length)


def join(shapes):
    out = shapes[0]
    for s in shapes[1:]:
        out += s
    return out


def ring(n, radius, phase=0.0):
    return [(radius * cos(2 * pi * i / n + phase), radius * sin(2 * pi * i / n + phase)) for i in range(n)]


def saw_outline(teeth, r_out, r_in, cx=0.0, cy=0.0):
    pts = []
    for i in range(teeth):
        a, s = 2 * pi * i / teeth, 2 * pi / teeth
        for frac, r in ((0.0, r_in), (0.18, r_out), (0.42, r_out * 0.96), (0.75, r_in)):
            pts.append((cx + r * cos(a + frac * s), cy + r * sin(a + frac * s)))
    return pts


def pedestal(x, height, width=3.0, z=0.0):
    """Bolted base block that mounts a weapon to a robot."""
    base = box(x, 0.2, z, 4.0, 0.4, width + 1.2) + box(x, height / 2 + 0.2, z, 2.2, height, width)
    heads = [cyly(x + dx, 0.5, z + dz, 0.22, 0.22) for dx in (-1.5, 1.5) for dz in (-width / 2, width / 2)]
    return base + join(heads)


# ---------------- the weapons ----------------
def vertical_spinner():
    c = 5.6
    disc = cylz(0, c, 0, 4.4, 0.7) - join([cylz(x, c + y, 0, 0.95, 2) for x, y in ring(5, 2.45, 0.3)]) - cylz(0, c, 0, 0.45, 2)
    teeth = join([Pos(0, c, 0) * (Rot(0, 0, a) * side([(-1.3, 4.0), (1.0, 4.0), (1.6, 5.3), (0.5, 5.2), (-0.4, 4.55)], -0.55, 0.55))
                  for a in (0, 120, 240)])
    bolts = join([cylz(5.0 * 0 + x, c + y, 0, 0.18, 1.4) for a in (90, 210, 330) for x, y in [(3.85 * cos(radians(a)), 3.85 * sin(radians(a)))]])
    arms = [side([(-1.0, c - 0.8), (-1.0, c + 0.8), (1.0, c + 0.8), (6.0, 1.4), (6.0, 0.4), (3.0, 0.4)], z0, z0 + 0.45)
            - side([(1.0, c - 1.5), (3.6, 1.9), (1.9, 2.3)], -3, 3) for z0 in (0.75, -1.2)]
    frame = join(arms) + box(4.9, 0.65, 0, 2.2, 0.5, 2.4)
    hub = cylz(0, c, 0, 1.0, 3.0) + cylz(0, c, 0, 0.4, 3.5)
    return [("disc", disc, STEEL), ("teeth", teeth + bolts, DARK), ("frame", frame - cylz(0, c, 0, 1.06, 3.2), GOLD),
            ("hub", hub, BLACK)]


def horizontal_bar():
    bar = top([(-1.2, -8.0), (1.2, -7.2), (1.2, 7.2), (-1.2, 8.0), (-1.2, 6.4), (-1.2, -6.4)], 1.0, 1.9)
    bar += top([(-1.7, 6.2), (-1.2, 5.6), (-1.2, 8.0)], 1.0, 1.9) + top([(1.7, -6.2), (1.2, -5.6), (1.2, -8.0)], 1.0, 1.9)
    bar -= cyly(0, 1.4, 0, 0.55, 3)
    hub = cyly(0, 2.6, 0, 1.35, 1.4) + cyly(0, 0.75, 0, 0.9, 0.5) + cyly(0, 3.65, 0, 0.75, 0.8) + cyly(0, 2.0, 0, 0.5, 3.6)
    spr = cyly(0, 4.25, 0, 1.6, 0.35) + join([box(1.65 * cos(a), 4.25, 1.65 * sin(a), 0.28, 0.35, 0.28)
                                              for a in [2 * pi * i / 18 for i in range(18)]])
    spr -= join([cyly(x, 4.25, z, 0.3, 2) for x, z in ring(5, 0.95)])
    nut = cyly(0, 4.8, 0, 0.65, 0.8)
    return [("bar", bar, RED), ("hub", hub, STEEL), ("sprocket", spr + nut, DARK)]


def horizontal_disc():
    disc = cyly(0, 1.3, 0, 6.5, 0.6) - join([cyly(x, 1.3, z, 1.35, 2) for x, z in ring(6, 4.0, 0.5)]) - cyly(0, 1.3, 0, 0.6, 2)
    teeth = join([cyly(x, 1.75, z, 0.28, 0.35) for a in (0, 180) for x, z in
                  [(6.0 * cos(radians(a + d)), 6.0 * sin(radians(a + d))) for d in (-8, 0, 8)]])
    blades = join([Rot(0, a, 0) * top([(6.2, -1.1), (7.3, -0.2), (6.2, 1.1), (5.7, 0)], 1.0, 1.6) for a in (90, 270)])
    hub = cyly(0, 1.9, 0, 1.7, 0.7) + cyly(0, 2.6, 0, 0.8, 1.0) + join([cyly(x, 2.35, z, 0.22, 0.3) for x, z in ring(6, 1.25)])
    return [("disc", disc, STEEL), ("edges", blades + teeth, DARK), ("hub", hub, BLACK)]


def drum():
    c = 2.6
    body = cylz(0, c, 0, 1.9, 7.0) - join([cylz(x, c + y, 0, 0.35, 8) for x, y in ring(6, 1.15)]) - cylz(0, c, 0, 0.5, 8)
    teeth = []
    for a, z in ((0, -2.2), (120, 0.0), (240, 2.2), (180, -2.2), (300, 0.0), (60, 2.2)):
        t = side([(-0.8, 1.6), (0.7, 1.6), (0.9, 2.5), (0.2, 2.55)], -0.75, 0.75)
        teeth.append(Pos(0, c, z) * (Rot(0, 0, a) * t))
    cheeks = join([side([(-0.9, c - 0.9), (-0.9, c + 0.9), (0.9, c + 0.9), (4.2, 3.0), (4.2, 0.2), (0.2, 0.2)], z0, z0 + 0.6)
                   for z0 in (3.7, -4.3)])
    cheeks += box(3.7, 1.6, 0, 1.0, 2.8, 7.6)
    axle = cylz(0, c, 0, 0.5, 9.4) + cylz(0, c, 4.55, 0.85, 0.35) + cylz(0, c, -4.55, 0.85, 0.35)
    return [("drum", body, DARK), ("teeth", join(teeth), STEEL), ("cheeks", cheeks - cylz(0, c, 0, 0.55, 12), RED), ("axle", axle, BLACK)]


def eggbeater():
    c = 3.2
    outline = [(-2.9, -1.2), (-1.8, -2.7), (1.2, -2.7), (2.9, -1.2), (2.9, 1.2), (1.8, 2.7), (-1.2, 2.7), (-2.9, 1.2)]
    hole = [(x * 0.62, y * 0.62) for x, y in outline]
    frames = join([Pos(0, c, z) * (side(outline, -0.4, 0.4) - side(hole, -1, 1)) for z in (-2.4, 2.4)])
    bars = join([box(x, c + y, 0, 0.9, 0.9, 5.6) for x, y in ((-2.35, 1.15), (2.35, -1.15))])
    hubs = join([box(0, c, z, 4.6, 0.7, 0.8) for z in (-2.4, 2.4)]) + cylz(0, c, 0, 0.5, 7.6)
    sup = join([side([(-0.8, c - 0.7), (-0.8, c + 0.7), (0.8, c + 0.7), (4.8, 1.4), (4.8, 0.3), (1.6, 0.3)], z0, z0 + 0.5)
                for z0 in (3.1, -3.6)]) + box(4.3, 0.55, 0, 1.4, 0.5, 6.4)
    return [("beater", frames + bars, STEEL), ("axle", hubs, BLACK), ("supports", sup - cylz(0, c, 0, 0.55, 10), DARK)]


def hammer():
    pivot = (3.5, 3.0)
    handle = side([(3.9, 2.7), (-3.6, 7.7), (-4.2, 6.9), (3.0, 2.2)], -0.45, 0.45)
    handle -= side([(1.6, 4.0), (-2.2, 6.55), (-2.45, 6.2), (1.35, 3.65)], -1, 1)
    head = Pos(-4.6, 7.9, 0) * (Rot(0, 0, 55) * (Box(2.4, 2.2, 2.6) + Pos(-1.75, 0, 0) * (Rot(0, -90, 0) * Cone(1.0, 0.2, 1.3))
                                                 + Pos(1.5, 0, 0) * (Rot(0, 90, 0) * Cylinder(1.15, 0.7))))
    base = pedestal(3.5, 2.8) - box(3.5, 3.0, 0, 3.0, 2.0, 1.1)
    pin = cylz(*pivot, 0, 0.55, 3.8) + cylz(*pivot, 1.95, 0.9, 0.35) + cylz(*pivot, -1.95, 0.9, 0.35)
    return [("head", head, DARK), ("handle", handle, STEEL), ("base", base, BLACK), ("pivot", pin, STEEL)]


def pick_axe():
    pts = [(4.4, 2.4), (4.6, 4.6), (3.4, 7.4), (0.8, 9.2), (-2.4, 9.1), (-4.4, 7.4), (-4.9, 4.2), (-3.5, 6.4), (-2.9, 6.1),
           (-2.7, 7.0), (-1.7, 6.6), (-1.4, 7.5), (-0.3, 7.0), (1.2, 6.8), (2.2, 5.4), (2.6, 2.6)]
    claw = side(pts, -0.55, 0.55) - join([cylz(x, y, 0, 0.35, 3) for x, y in ((3.4, 4.6), (2.2, 7.0), (-0.2, 8.2))])
    tip = side([(-4.9, 4.2), (-4.4, 7.4), (-3.5, 6.4)], -0.62, 0.62)
    base = pedestal(3.6, 2.4) - box(3.6, 2.8, 0, 3.0, 1.6, 1.3)
    pin = cylz(3.6, 2.7, 0, 0.5, 3.8)
    return [("claw", claw - cylz(3.6, 2.7, 0, 0.55, 3), RED), ("tip", tip, STEEL), ("base", base, BLACK), ("pin", pin, STEEL)]


def hammer_saw():
    cx, cy = -4.2, 7.2
    blade = side(saw_outline(28, 3.4, 2.9, cx, cy), -0.2, 0.2) - join([cylz(cx + x, cy + y, 0, 0.7, 2) for x, y in ring(4, 1.7, 0.4)]) - cylz(cx, cy, 0, 0.35, 2)
    arms = []
    for z0 in (0.45, -0.85):
        a = side([(4.6, 2.2), (3.2, 3.6), (cx, cy + 0.9), (cx - 0.8, cy), (cx, cy - 0.9), (2.6, 2.0)], z0, z0 + 0.4)
        arms.append(a - join([cylz(x, y, 0, 0.35, 4) for x, y in ((1.6, 3.9), (0.0, 4.7), (-1.6, 5.5))]))
    spacers = cylz(cx, cy, 0, 0.8, 1.9) + cylz(1.0, 4.2, 0, 0.3, 1.7) + cylz(cx, cy, 0, 0.35, 2.4)
    base = pedestal(3.8, 2.2) - box(3.8, 2.7, 0, 3.0, 1.6, 1.9)
    return [("blade", blade, TEAL), ("arms", join(arms) - cylz(cx, cy, 0, 0.8, 4), BLACK), ("axle", spacers, STEEL), ("base", base, DARK)]


def flipper():
    plate = side([(-6.5, 0.15), (-6.3, 0.0), (3.6, 2.7), (3.6, 3.25), (-6.4, 0.45)], -3.6, 3.6)
    plate -= join([cyly(x, 1.5, z, 0.55, 5) for x in (-3.0, -0.6, 1.8) for z in (-2.0, 2.0)])
    ribs = join([side([(-3.5, 0.9), (3.4, 2.8), (3.4, 2.0), (-1.0, 0.9)], z - 0.25, z + 0.25) for z in (-0.9, 0.9)])
    cyl = Pos(2.0, 1.3, 0) * (Rot(0, 0, -20) * (Rot(90, 0, 0) * Cylinder(0.75, 1.8))) + cyly(1.65, 2.2, 0, 0.35, 1.0)
    frame = box(3.2, 0.25, 0, 5.0, 0.5, 7.2) + join([side([(3.0, 0.4), (5.2, 0.4), (4.4, 3.4), (3.4, 3.4)], z - 0.3, z + 0.3) for z in (-3.0, 3.0)])
    hinge = cylz(3.9, 3.0, 0, 0.4, 7.6)
    return [("plate", plate, STEEL), ("ribs", ribs, DARK), ("ram", cyl, GOLD), ("frame", frame - cylz(3.9, 3.0, 0, 0.45, 8), BLACK), ("hinge", hinge, STEEL)]


def lifter():
    forks = []
    for z in (-2.4, 2.4):
        f = side([(-7.0, 0.0), (-6.4, 0.55), (1.0, 1.1), (3.4, 3.6), (4.6, 3.6), (4.6, 2.4), (2.2, 0.3), (-6.6, 0.0)], z - 0.55, z + 0.55)
        forks.append(f - join([cylz(x, 0.62, z, 0.2, 3) for x in (-3.4, -1.6, 0.2)]))
    cross = cylz(0.8, 1.0, 0, 0.35, 6.0) + cylz(4.0, 3.0, 0, 0.45, 7.2)
    base = join([pedestal(4.2, 2.6, 0.8, z) for z in (-3.7, 3.7)]) + box(4.9, 0.25, 0, 1.2, 0.5, 6.4)
    return [("forks", join(forks) - cylz(4.0, 3.0, 0, 0.5, 8), STEEL), ("shafts", cross, DARK), ("mounts", base - cylz(4.0, 3.0, 0, 0.5, 10), BLACK)]


def crusher():
    jaw = side([(3.8, 3.0), (4.0, 4.8), (2.2, 7.0), (-0.8, 7.6), (-3.4, 6.2), (-4.3, 2.4), (-3.2, 4.4), (-2.0, 5.4), (0.0, 5.8), (1.8, 4.8), (2.6, 3.0)], -0.7, 0.7)
    jaw -= join([cylz(x, y, 0, 0.45, 3) for x, y in ((2.4, 5.6), (-0.2, 6.6))])
    point = side([(-4.3, 2.4), (-3.85, 4.6), (-3.2, 4.4)], -0.35, 0.35)
    lower = side([(-6.0, 0.0), (-5.8, 0.5), (-3.0, 1.2), (1.0, 1.4), (4.6, 3.8), (4.6, 0.0)], -2.2, 2.2)
    lower -= side([(-3.6, 0.7), (4.0, 0.7), (4.0, 5), (-3.6, 5)], -0.95, 0.95)
    ram = Pos(2.6, 1.9, 0) * (Rot(0, 0, -35) * (Rot(90, 0, 0) * Cylinder(0.6, 2.4)))
    pin = cylz(3.3, 3.2, 0, 0.55, 4.8) + cylz(3.3, 3.2, 2.45, 0.9, 0.3) + cylz(3.3, 3.2, -2.45, 0.9, 0.3)
    return [("jaw", jaw - cylz(3.3, 3.2, 0, 0.6, 3), RED), ("point", point, STEEL), ("lower", lower - cylz(3.3, 3.2, 0, 0.6, 6), DARK),
            ("ram", ram, GOLD), ("pin", pin, STEEL)]


def grabber():
    claws = []
    for s in (1, -1):
        outer = [(4.0, 1.4), (1.5, 4.6), (-2.0, 5.6), (-5.4, 4.2), (-7.0, 1.2), (-5.0, 2.8), (-2.2, 3.8), (0.4, 3.2), (2.4, 0.8)]
        c = top([(x, s * z) for x, z in outer], 0.9, 1.5)
        c -= join([cyly(x, 1.2, s * z, 0.3, 3) for x, z in ((1.2, 3.6), (-1.2, 4.5), (-3.6, 4.1))])
        claws.append(c)
    pins = join([cyly(3.2, 1.4, s * 1.4, 0.45, 1.8) for s in (1, -1)])
    base = box(4.0, 0.45, 0, 2.6, 0.9, 5.2) + box(4.6, 1.4, 0, 1.4, 1.2, 3.0) + cylx(3.1, 1.3, 0, 0.5, 1.8)
    base += join([cyly(4.9, 2.05, z, 0.22, 0.25) for z in (-1.0, 1.0)])
    return [("claws", join(claws) - join([cyly(3.2, 1.4, s * 1.4, 0.5, 3) for s in (1, -1)]), STEEL), ("pivots", pins, DARK), ("base", base - pins, BLACK)]


WEAPONS = [
    ("01", "Vertical spinner", vertical_spinner), ("02", "Horizontal bar spinner", horizontal_bar),
    ("03", "Horizontal disc spinner", horizontal_disc), ("04", "Drum spinner", drum),
    ("05", "Eggbeater", eggbeater), ("06", "Hammer", hammer), ("07", "Pickaxe sting", pick_axe),
    ("08", "Hammer saw", hammer_saw), ("09", "Flipper", flipper), ("10", "Lifter forks", lifter),
    ("11", "Crusher jaw", crusher), ("12", "Grabber claws", grabber),
]


def mesh(shape):
    verts, tris = shape.tessellate(0.012, 0.12)
    pos, nor = [], []
    for t in tris:
        a, b, c = (verts[i] for i in t)
        n = (b - a).cross(c - a)
        n = n.normalized() if n.length > 1e-9 else n
        for v in (a, b, c):
            pos += [round(v.X, 4), round(v.Y, 4), round(v.Z, 4)]
            nor += [round(n.X, 4), round(n.Y, 4), round(n.Z, 4)]
    attr = lambda data: {"itemSize": 3, "type": "Float32Array", "array": data, "normalized": False}
    return {"metadata": {"version": 4.6, "type": "BufferGeometry"}, "type": "BufferGeometry",
            "data": {"attributes": {"position": attr(pos), "normal": attr(nor)}}}


if __name__ == "__main__":
    out = []
    for num, name, make in WEAPONS:
        parts, low = [], 1e9
        for pname, shape, color in make():
            assert shape.is_valid, f"{name}/{pname} is not a valid solid"
            low = min(low, shape.bounding_box().min.Y)
            parts.append({"name": pname, "color": color, "mass": round(shape.volume * 7.8 / 1000, 3), "mesh": mesh(shape)})
        for p in parts:
            p["lift"] = round(-low, 4)
        out.append({"num": num, "name": name, "parts": parts})
        print(f"{num} {name:24} parts={len(parts)} solid steel={sum(p['mass'] for p in parts):.2f} kg")
    (HERE / "weapons.json").write_text(json.dumps(out), encoding="utf-8")
