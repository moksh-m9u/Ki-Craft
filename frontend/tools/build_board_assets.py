"""Convert pinned Eagle and KiCad assets into the homepage board scene.

Writes ``public/kicraft/board-data.json``, which
``src/features/home/board-inspector.tsx`` fetches: board size, copper routes,
pads, vias, component positions and packed triangle meshes. Run it only to
regenerate that file: ``python frontend/tools/build_board_assets.py``. It uses
the standard library and downloads the pinned Adafruit and KiCad sources.
"""

from base64 import b64encode
from collections.abc import Iterable
import json
from math import cos, radians, sin, sqrt
from pathlib import Path
import re
from struct import pack
from tempfile import TemporaryDirectory
from urllib.parse import quote
from urllib.request import urlretrieve
import xml.etree.ElementTree as ET

KICAD_REV = "77f64a6eb11bfdf26611488c57926fc7cac232d5"
KICAD_ROOT = f"https://gitlab.com/kicad/libraries/kicad-packages3D/-/raw/{KICAD_REV}/"
FEATHER_REV = "ea88166891ee0a1697a3899a5d55ab3722a2f125"
FEATHER_ROOT = (
    f"https://raw.githubusercontent.com/adafruit/Adafruit-Feather-RP2040-PCB/{FEATHER_REV}/"
)
MODELS = {
    "usb": "Connector_USB.3dshapes/USB_C_Receptacle_GCT_USB4085.wrl",
    "chip": "Package_DFN_QFN.3dshapes/QFN-56-1EP_7x7mm_P0.4mm_EP3.2x3.2mm.wrl",
    "header16": "Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x16_P2.54mm_Vertical.wrl",
    "header12": "Connector_PinHeader_2.54mm.3dshapes/PinHeader_1x12_P2.54mm_Vertical.wrl",
    "regulator": "Package_TO_SOT_SMD.3dshapes/SOT-23-5.wrl",
    "capacitor": "Capacitor_SMD.3dshapes/C_0805_2012Metric.wrl",
    "capacitor0603": "Capacitor_SMD.3dshapes/C_0603_1608Metric.wrl",
    "resistor": "Resistor_SMD.3dshapes/R_0603_1608Metric.wrl",
    "crystal": "Crystal.3dshapes/Crystal_SMD_3225-4Pin_3.2x2.5mm.wrl",
    "flash": "Package_SO.3dshapes/SOIC-8_3.9x4.9mm_P1.27mm.wrl",
    "button": "Button_Switch_SMD.3dshapes/SW_SPST_TL3342.wrl",
    "led": "LED_SMD.3dshapes/LED_0603_1608Metric.wrl",
    "battery": "Connector_JST.3dshapes/JST_PH_S2B-PH-K_1x02_P2.00mm_Horizontal.wrl",
    "debug": "Connector_PinHeader_1.27mm.3dshapes/PinHeader_2x05_P1.27mm_Vertical.wrl",
    "diode": "Diode_SMD.3dshapes/D_SOD-123.wrl",
}
BOARD_FILE = "Adafruit Feather RP2040 Original.brd"
OUTPUT = Path(__file__).resolve().parents[1] / "public" / "kicraft" / "board-data.json"
WIDTH = 50.8
HEIGHT = 22.86


def numbers(text: str) -> list[float]:
    """Parse a space- or comma-separated VRML numeric sequence."""
    return list(map(float, text.replace(",", " ").split()))


def face_normal(a: tuple, b: tuple, c: tuple) -> tuple[float, float, float] | None:
    """Compute one unit normal for a nondegenerate triangle."""
    ux, uy, uz = (b[i] - a[i] for i in range(3))
    vx, vy, vz = (c[i] - a[i] for i in range(3))
    cross = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx)
    length = sqrt(sum(value * value for value in cross))
    return tuple(value / length for value in cross) if length else None


def encode_model(text: str, name: str) -> str:
    """Read KiCad's flat VRML triangle export and pack its rendered vertices."""
    materials = {
        key: tuple(round(255 * c) for c in numbers(color))
        for key, color in re.findall(
            r"material DEF ([\w-]+) Material\s*\{[^}]*?diffuseColor\s+([^\n]+)", text
        )
    }
    if name == "usb":
        materials["MET-01"] = (144, 150, 152)
    result = bytearray()
    for shape in text.split("Shape {"):
        point_match = re.search(r"point\s*\[([^\]]+)\]", shape)
        index_match = re.search(r"coordIndex\s*\[([^\]]+)\]", shape)
        if not point_match or not index_match:
            continue
        material = re.search(r"material USE\s+([\w-]+)", shape)
        color = materials[material[1]] if material else (170, 180, 183)
        values = [value * 2.54 for value in numbers(point_match[1])]
        points = list(zip(values[::3], values[1::3], values[2::3]))
        if name == "usb":
            points = [(x - 2.95, y + 4.0, z) for x, y, z in points]
        if name.startswith("header"):
            pin_count = int(name[6:])
            points = [(x, y + (pin_count - 1) * 1.27, z) for x, y, z in points]
        indices = [int(value) for value in numbers(index_match[1])]
        polygon = []
        for index in indices:
            if index != -1:
                polygon.append(points[index])
                continue
            for b, c in zip(polygon[1:], polygon[2:]):
                a = polygon[0]
                normal = face_normal(a, b, c)
                if normal:
                    for point in (a, b, c):
                        result.extend(pack(
                            "<3h3b3B", *(round(value * 1000) for value in point),
                            *(round(value * 127) for value in normal), *color,
                        ))
            polygon = []
    if not result:
        raise ValueError(f"No geometry found for {name}")
    return b64encode(result).decode("ascii")


def rotation(element: ET.Element) -> float:
    """Read an Eagle rotation in degrees."""
    return float(element.get("rot", "R0").split("R")[-1])


def attrs(element: ET.Element, keys: Iterable[str]) -> list[float]:
    """Read and round the requested numeric Eagle attributes."""
    return [round(float(element.get(key, "0")), 4) for key in keys]


def model_for(element: ET.Element) -> tuple[str, float, float] | None:
    """Pick the mesh, size multiplier and angle adjustment for a fitted part."""
    name = element.get("name", "")
    package = element.get("package", "")
    specific = {
        "X6": ("usb", 1, 0), "IC1": ("chip", 1, 0),
        "JP1": ("header16", 1, -90), "JP3": ("header12", 1, -90),
        "U1": ("flash", 1, 0), "Y1": ("crystal", .79, 0),
        "X1": ("battery", 1, 180), "X2": ("debug", 1, 90),
        "LED1": ("led", 2, 0), "CONN1": ("battery", .56, 0),
        "D4": ("diode", 1, 0),
    }
    if name in specific:
        return specific[name]
    for prefix, model in (
        ("SOT23", "regulator"), ("BTN_", "button"), ("CHIPLED", "led"),
    ):
        if package.startswith(prefix):
            return model, 1, 0
    if name.startswith("C"):
        return ("capacitor" if package.startswith("0805") else "capacitor0603"), 1, 0
    if name.startswith("R"):
        return "resistor", 1, 0
    return None


def neopixel_trace(board: ET.Element) -> list[tuple[float, float]]:
    """Order the original top-layer NEOPIX wires from the RP2040 to the LED."""
    signal = board.find("signals/signal[@name='NEOPIX']")
    controller = board.find("elements/element[@name='IC1']")
    if signal is None or controller is None:
        raise ValueError("The Feather board has no NEOPIX signal or controller")
    segments = [
        (tuple(attrs(wire, ("x1", "y1"))), tuple(attrs(wire, ("x2", "y2"))))
        for wire in signal.findall("wire[@layer='1']")
    ]
    ends = [point for segment in segments for point in segment
            if sum(point in other for other in segments) == 1]
    if len(ends) != 2:
        raise ValueError("The NEOPIX top layer is not a single route")
    x, y = attrs(controller, ("x", "y"))
    points = [min(ends, key=lambda point: (point[0] - x)**2 + (point[1] - y)**2)]
    while segments:
        last = points[-1]
        index = next((index for index, edge in enumerate(segments) if last in edge), None)
        if index is None:
            raise ValueError("The NEOPIX top layer has disconnected wires")
        first, second = segments.pop(index)
        points.append(second if first == last else first)
    return points


def board_data(source: Path) -> dict:
    """Extract board outline size, routed copper, mounting holes, pads and parts."""
    board = ET.parse(source).find(".//board")
    if board is None:
        raise ValueError("The Eagle file has no board")
    routes = [
        attrs(wire, ("x1", "y1", "x2", "y2", "width")) + [int(wire.get("layer", "1"))]
        for wire in board.findall("signals/signal/wire") if wire.get("layer") in ("1", "16")
    ]
    vias = [attrs(via, ("x", "y", "drill")) for via in board.findall("signals/signal/via")]
    packages = {
        (library.get("name"), package.get("name")): package
        for library in board.findall("libraries/library")
        for package in library.findall("packages/package")
    }
    pads, parts = [], []
    for element in board.findall("elements/element"):
        name = element.get("name", "")
        x, y = attrs(element, ("x", "y"))
        degrees = rotation(element)
        angle = radians(degrees)
        flipped = element.get("rot", "").startswith("M")
        package = packages[(element.get("library"), element.get("package"))]
        if not flipped:
            for pad in package.findall("smd") + package.findall("pad"):
                px, py, dx, dy, hole, diameter = attrs(pad, ("x", "y", "dx", "dy", "drill", "diameter"))
                pads.append([
                    round(x + px*cos(angle) - py*sin(angle), 4),
                    round(y + px*sin(angle) + py*cos(angle), 4),
                    dx or diameter or hole + .65, dy or diameter or hole + .65,
                    degrees + rotation(pad), hole,
                ])
        model = model_for(element) if not flipped else None
        if model:
            kind, size, angle_offset = model
            parts.append([name, kind, x, y, degrees + angle_offset, size])
    return {
        "size": [WIDTH, HEIGHT], "routes": routes, "vias": vias, "pads": pads,
        "holes": [[x, y, 2.54] for x in (2.54, 48.26) for y in (2.54, 20.32)], "parts": parts,
        "neopixelTrace": neopixel_trace(board),
    }


def main() -> None:
    """Download the pinned source assets and write the single offline data file."""
    with TemporaryDirectory() as temp:
        folder = Path(temp)
        board_path = folder / BOARD_FILE
        urlretrieve(FEATHER_ROOT + quote(BOARD_FILE), board_path)
        data = board_data(board_path)
        geometry = {}
        for name, source in MODELS.items():
            model = folder / f"{name}.wrl"
            urlretrieve(KICAD_ROOT + source, model)
            geometry[name] = encode_model(model.read_text(), name)
        data["meshes"] = geometry
        OUTPUT.write_text(json.dumps(data, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
