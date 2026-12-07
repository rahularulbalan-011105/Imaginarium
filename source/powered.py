"""Three powered weapon presets: weapon + actuator + driver + Arduino + wiring + code.

Loads each into the local editor, runs it and takes side-view pictures at several moments.
Run with the system Python (after cad.py): python robot/weapons/powered.py
"""
import json
import subprocess
import time
from math import atan2, cos, sin, sqrt
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
OUT = HERE / "powered"
OUT.mkdir(exist_ok=True)
URL = "http://localhost:5173/Imaginarium/"
WEAPONS = {w["num"]: w for w in json.loads((HERE / "weapons.json").read_text(encoding="utf-8"))}
HP, PI = 1.5707963267948966, 3.141592653589793
T = 0.6                                  # mounting plate thickness (cm)
BO_SHAFT = (2.559, 2.079, -0.055)        # shaft tip in the BO motor's frame
SERVO_S = 1.69
SERVO_HORN = (0.0, 1.013, 0.115)         # horn pivot in the servo's frame (x SERVO_S)
TAG = f"pw{int(time.time()) % 100000}"


def matrix(rot):
    """three.js Euler XYZ as a 3x3 row matrix."""
    a, b, g = rot
    ca, sa, cb, sb, cg, sg = cos(a), sin(a), cos(b), sin(b), cos(g), sin(g)
    return [[cb * cg, -cb * sg, sb],
            [ca * sg + sa * sb * cg, ca * cg - sa * sb * sg, -sa * cb],
            [sa * sg - ca * sb * cg, sa * cg + ca * sb * sg, ca * cb]]


def apply(m, v):
    return [sum(m[i][j] * v[j] for j in range(3)) for i in range(3)]


def transpose(m):
    return [list(r) for r in zip(*m)]


def mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(3)) for j in range(3)] for i in range(3)]


def quat(m):
    t = m[0][0] + m[1][1] + m[2][2]
    if t > 0:
        s = 0.5 / sqrt(t + 1)
        return ((m[2][1] - m[1][2]) * s, (m[0][2] - m[2][0]) * s, (m[1][0] - m[0][1]) * s, 0.25 / s)
    i = max(range(3), key=lambda k: m[k][k])
    j, k = (i + 1) % 3, (i + 2) % 3
    s = 2 * sqrt(1 + m[i][i] - m[j][j] - m[k][k])
    q = [0.0, 0.0, 0.0, (m[k][j] - m[j][k]) / s]
    q[i], q[j], q[k] = 0.25 * s, (m[j][i] + m[i][j]) / s, (m[k][i] + m[i][k]) / s
    return tuple(q)


def vec(v):
    return dict(zip("xyz", (round(float(x), 4) for x in v)))


class Rig:
    """A weapon on a mounting plate with its electronics."""

    def __init__(self, key, plate_x0, plate_x1):
        self.p = f"{TAG}_{key}_"
        self.objects, self.bonds, self.attach, self.wires = [], {}, {}, {}
        cx = (plate_x0 + plate_x1) / 2
        self.plate = self.box("plate", (cx, T / 2, 0), (plate_x1 - plate_x0, T, 13), "#2b2f36", 1.2)
        ex = plate_x1 - 4.5
        self.uno = self.fix(self.add("uno", "arduino", (ex, T + 0.6, 2.8), "#138c8c", 0.025, rot=(-HP, 0, 0)))
        self.ex = ex
        for dx in (plate_x0 + 0.8, plate_x1 - 0.8):          # plate bolts
            for z in (-5.8, 5.8):
                self.box(f"bolt{len(self.objects)}", (dx, T + 0.15, z), (0.6, 0.3, 0.6), "#c3cad3", 0.002, fixed=True)

    def add(self, name, kind, pos, color, mass, rot=(0, 0, 0), scale=(1, 1, 1), **extra):
        oid = self.p + name
        self.objects.append({"id": oid, "name": name, "type": kind, "position": vec(pos), "rotation": vec(rot),
                             "scale": vec(scale), "color": color, "material": "metallic", "visible": True,
                             "metadata": {}, "physics": {"mass": mass}, **extra})
        return oid

    def get(self, oid):
        return next(o for o in self.objects if o["id"] == oid)

    def box(self, name, pos, size, color, mass, fixed=False):
        oid = self.add(name, "box", pos, color, mass, scale=[v / 2 for v in size])
        return self.fix(oid) if fixed else oid

    def fix(self, child):
        """Bond a part rigidly to the plate, keeping its rotation."""
        c, p = self.get(child), self.get(self.plate)
        ps = [p["scale"][k] for k in "xyz"]
        r = matrix([c["rotation"][k] for k in "xyz"])
        m = []
        for j, k in enumerate("xyz"):
            m += [r[i][j] * c["scale"][k] / ps[i] for i in range(3)] + [0]
        m += [(c["position"][k] - p["position"][k]) / ps[i] for i, k in enumerate("xyz")] + [1]
        self.bonds["bond_" + child] = {"id": "bond_" + child, "parentId": self.plate, "childId": child,
                                       "relativeMatrix": [round(v, 5) for v in m]}
        return child

    def weapon(self, num, part, name=None):
        w = next(q for q in WEAPONS[num]["parts"] if q["name"] == part)
        return self.add(name or part, "csg", (0, w["lift"] + T, 0), w["color"], max(w["mass"], 0.002),
                        geometryJSON=w["mesh"])

    def lift(self, num):
        return WEAPONS[num]["parts"][0]["lift"] + T

    def motor(self, name, axle_x, axle_y, shaft_tip_z):
        """BO motor, shaft pointing +Z, body running toward +X from the axle."""
        rot = (-HP, 0, PI)
        off = apply(matrix(rot), BO_SHAFT)
        return self.add(name, "motor_bo", (axle_x - off[0], axle_y - off[1], shaft_tip_z - off[2]), "#facc15", 0.03,
                        rot=rot, gearRatio=48)

    def servo(self, name, pivot):
        """MG996R, horn at `pivot`, turning about +Z."""
        rot = (HP, 0, 0)
        off = apply(matrix(rot), [v * SERVO_S for v in SERVO_HORN])
        sid = self.add(name, "servo", [p - o for p, o in zip(pivot, off)], "#33415c", 0.055, rot=rot,
                       scale=(SERVO_S,) * 3, variant="mg996r")
        self.get(sid)["physics"]["servo"] = {"preset": "mg996r"}
        return sid

    def servo_post(self, sid):
        """Bracket from the plate up to the underside of a servo."""
        c = self.get(sid)["position"]
        bottom = c["y"] - 2.2
        self.box("servo_bracket", (c["x"], (T + bottom) / 2, c["z"]), (1.4, max(bottom - T, 0.2) + 0.3, 3.2), "#59616c", 0.04,
                 fixed=True)

    def ride(self, child, host):
        """Mount a part on a motor shaft or servo horn with its exact transform in that frame."""
        c, h = self.get(child), self.get(host)
        hr = matrix([h["rotation"][k] for k in "xyz"])
        s = h["scale"]["x"]
        local = BO_SHAFT if h["type"] == "motor_bo" else SERVO_HORN
        pivot = [h["position"][k] + v * s for k, v in zip("xyz", apply(hr, local))]
        inv = transpose(hr)
        pos = [v / s for v in apply(inv, [c["position"][k] - pivot[i] for i, k in enumerate("xyz")])]
        q = quat(mul(inv, matrix([c["rotation"][k] for k in "xyz"])))
        self.attach[child] = host
        c["attach"] = {"motorId": host, "position": vec(pos), "quaternion": dict(zip("xyzw", (round(v, 6) for v in q))),
                       "scale": vec([c["scale"][k] / s for k in "xyz"])}

    def wire(self, a, b):
        self.wires[f"{self.p}w{len(self.wires)}"] = {"fromPinId": a, "toPinId": b}

    def drive(self, motor):
        """L298N channel A on D5/D6 for one motor."""
        drv = self.fix(self.add("driver", "l298n", (self.ex, T + 0.35, -3.2), "#c0392b", 0.03))
        for a, b in ((f"{self.uno}:D5", f"{drv}:IN1"), (f"{self.uno}:D6", f"{drv}:IN2"), (f"{self.uno}:GND1", f"{drv}:GND"),
                     (f"{drv}:OUT1", f"{motor}:TERM_A"), (f"{drv}:OUT2", f"{motor}:TERM_B")):
            self.wire(a, b)

    def signal(self, servo):
        for a, pin in ((f"{self.uno}:D9", "SIGNAL"), (f"{self.uno}:5V", "VCC"), (f"{self.uno}:GND2", "GND")):
            self.wire(a, f"{servo}:{pin}")

    def project(self, pid, name, code):
        return {"projectId": pid, "name": name, "version": "1.1", "objects": self.objects,
                "settings": {"gridVisible": True, "axesVisible": True},
                "electronics": {"connections": self.wires, "code": code, "attachments": self.attach,
                                "blocksJson": None, "blocksCode": None},
                "surface": {"patches": {}}, "rigid": {"bonds": self.bonds}, "joints": {"joints": {}},
                "robots": {"blueprints": {}}, "physics": {"version": 1, "customGravity": -9.80665}}


SPIN_CODE = """// Vertical spinner: spin up, hold, spin down.
// L298N IN1 = D5, IN2 = D6
const int IN1 = 5, IN2 = 6;

void setup() {
  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
  digitalWrite(IN2, LOW);
  delay(1000);
}

void loop() {
  for (int s = 0; s <= 255; s += 15) { analogWrite(IN1, s); delay(80); }   // spin up
  delay(3000);                                                            // attack
  analogWrite(IN1, 0);                                                    // stop
  delay(2000);
}
"""

HAMMER_CODE = """// Hammer: raise, strike, recover. Servo signal = D9
#include <Servo.h>
Servo arm;
const int RAISED = 70, STRIKE = 122;

void setup() {
  arm.attach(9);
  arm.write(RAISED);
  delay(1500);
}

void loop() {
  arm.write(STRIKE);     // hit
  delay(1500);
  arm.write(RAISED);     // recover
  delay(1500);
}
"""

SAW_CODE = """// Hammer saw: spin the blade, chop down, lift, stop.
// Saw motor: L298N IN1 = D5, IN2 = D6. Arm servo = D9
#include <Servo.h>
Servo arm;
const int IN1 = 5, IN2 = 6;
const int UP = 80, DOWN = 114;

void setup() {
  pinMode(IN1, OUTPUT);
  pinMode(IN2, OUTPUT);
  digitalWrite(IN2, LOW);
  arm.attach(9);
  arm.write(UP);
  delay(1000);
}

void loop() {
  analogWrite(IN1, 255);                                     // blade on
  delay(800);
  for (int a = UP; a <= DOWN; a += 2) { arm.write(a); delay(60); }   // chop
  delay(800);
  for (int a = DOWN; a >= UP; a -= 2) { arm.write(a); delay(30); }   // lift
  analogWrite(IN1, 0);                                       // blade off
  delay(1500);
}
"""


def vertical_spinner():
    r = Rig("spin", -4.5, 17.0)
    axle_y = r.lift("01") + 5.6
    r.fix(r.weapon("01", "frame"))
    m = r.fix(r.motor("weapon_motor", 0.0, axle_y, -1.75))
    r.box("motor_post", (3.6, (T + axle_y - 1.2) / 2 + 0.3, -3.9), (2.0, axle_y - 1.2 - T, 2.4), "#59616c", 0.05, fixed=True)
    for part in ("disc", "teeth", "hub"):
        r.ride(r.weapon("01", part), m)
    r.drive(m)
    return r.project("preset-vertical-spinner", "Weapon: Vertical spinner", SPIN_CODE)


def hammer():
    r = Rig("ham", -3.0, 17.0)
    pivot = (3.5, r.lift("06") + 3.0, -2.0)
    r.fix(r.weapon("06", "base"))
    r.fix(r.weapon("06", "pivot"))
    s = r.fix(r.servo("hammer_servo", pivot))
    r.servo_post(s)
    for part in ("handle", "head"):
        r.ride(r.weapon("06", part), s)
    r.signal(s)
    return r.project("preset-hammer", "Weapon: Hammer", HAMMER_CODE)


def hammer_saw():
    r = Rig("saw", -3.0, 17.0)
    pivot = (3.8, r.lift("08") + 2.7, -2.0)
    r.fix(r.weapon("08", "base"))
    s = r.fix(r.servo("arm_servo", pivot))
    r.servo_post(s)
    r.ride(r.box("drive_shaft", (3.8, r.lift("08") + 2.7, -1.35), (0.7, 0.7, 1.4), "#c3cad3", 0.01), s)
    r.ride(r.box("motor_mount", (-2.6, r.lift("08") + 6.5, -1.05), (2.6, 1.4, 0.45), "#59616c", 0.01), s)
    r.ride(r.weapon("08", "arms"), s)
    r.ride(r.weapon("08", "axle"), s)
    m = r.motor("saw_motor", -4.2, r.lift("08") + 7.2, -1.2)
    r.ride(m, s)                                  # the saw motor travels with the arm
    r.ride(r.weapon("08", "blade"), m)            # the blade turns on that motor
    r.drive(m)
    r.signal(s)
    return r.project("preset-hammer-saw", "Weapon: Hammer saw", SAW_CODE)


PRESETS = [("weapon-vertical-spinner", vertical_spinner, (3.0, 3.6, 4.2, 6.0)),
           ("weapon-hammer", hammer, (1.0, 2.3, 4.0, 5.3)),
           ("weapon-hammer-saw", hammer_saw, (1.4, 2.4, 3.0, 5.2))]

LOAD = "d => window.dispatchEvent(new CustomEvent('constructa:load-project', {detail: d}))"


def connect(p):
    try:
        return p.chromium.connect_over_cdp("http://127.0.0.1:9333")
    except Exception:
        edge = next(e for e in (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                                r"C:\Program Files\Microsoft\Edge\Application\msedge.exe") if Path(e).exists())
        subprocess.Popen([edge, "--remote-debugging-port=9333", f"--user-data-dir={HERE.parent / '.browser-profile'}",
                          "--no-first-run", "--new-window", URL])
        time.sleep(8)
        return p.chromium.connect_over_cdp("http://127.0.0.1:9333")


if __name__ == "__main__":
    rows = []
    with sync_playwright() as p:
        ctx = connect(p).contexts[0]
        tabs = [x for x in ctx.pages if "localhost:5173/Imaginarium" in x.url]
        page = tabs[-1] if tabs else ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        for key, make, moments in PRESETS:
            project = make()
            (OUT / f"{key}.json").write_text(json.dumps(project), encoding="utf-8")
            page.goto(URL, wait_until="networkidle", timeout=120000)
            page.bring_to_front()
            time.sleep(5)
            page.keyboard.press("Escape")
            page.evaluate(LOAD, project)
            time.sleep(6)
            page.keyboard.press("Escape")
            page.keyboard.press("f")
            time.sleep(1.5)
            page.screenshot(path=str(OUT / f"{key}-built.png"))
            page.get_by_text("FRONT", exact=True).first.click(force=True)
            time.sleep(1.5)
            page.get_by_role("button", name="Code", exact=True).click()
            time.sleep(2)
            page.get_by_role("button", name="Run").first.click()
            start = time.time()
            time.sleep(moments[0] - 0.6)
            page.screenshot(path=str(OUT / f"{key}-code.png"))
            page.get_by_role("button", name="Design", exact=True).click()
            shots = []
            for i, when in enumerate(moments):
                time.sleep(max(0, start + when - time.time()))
                shot = OUT / f"{key}-t{i}.png"
                page.screenshot(path=str(shot))
                shots.append((when, shot))
            rows.append((key, shots))
            print(key, "loaded and run; errors:", errors[:3] or "none")
            errors.clear()

    font = ImageFont.truetype("arial.ttf", 20)
    sheet = Image.new("RGB", (4 * 480, len(rows) * 330), "white")
    draw = ImageDraw.Draw(sheet)
    for row, (key, shots) in enumerate(rows):
        views = []
        for col, (when, shot) in enumerate(shots):
            img = Image.open(shot).convert("RGB")
            view = img.crop((0, int(img.height * 0.17), int(img.width * 0.74), int(img.height * 0.82)))
            views.append(view)
            small = view.copy()
            small.thumbnail((480, 300))
            sheet.paste(small, (col * 480, row * 330 + 28))
            draw.text((col * 480 + 8, row * 330 + 4), f"{key}  t={when}s", fill="black", font=font)
        moved = [ImageChops.difference(views[0], v).getbbox() is not None for v in views[1:]]
        print(key, "picture changes versus first frame:", moved)
    sheet.save(OUT / "motion.png")
