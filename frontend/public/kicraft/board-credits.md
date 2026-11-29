# PCB scene sources

The board artwork, original copper routing, mounting-hole positions and part placements in `board-data.json` are adapted from the **Adafruit Feather RP2040 Original** Eagle file, designed by Adafruit Industries. The browser draws the routed copper in a new palette and uses a custom KiCraft marking. The [upstream notice](adafruit-feather-notice.md) identifies the design license as Creative Commons Attribution-ShareAlike. This adaptation is distributed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). [Adafruit's pinned source board](https://github.com/adafruit/Adafruit-Feather-RP2040-PCB/blob/ea88166891ee0a1697a3899a5d55ab3722a2f125/Adafruit%20Feather%20RP2040%20Original.brd)

The component meshes come from the **KiCad Packages3D** library and are distributed under [CC BY-SA 4.0 with the KiCad library exception](https://www.kicad.org/libraries/license/). The conversion triangulates the exported geometry, quantizes vertices, and adjusts some centers, material colors, and placement rotations for the presentation. [KiCad Packages3D source revision](https://gitlab.com/kicad/libraries/kicad-packages3D/-/tree/77f64a6eb11bfdf26611488c57926fc7cac232d5)

The animation places 48 separate component instances using 15 mesh sources. Several parts use representative package geometry, including the USB-C receptacle and JST-style connectors. The composition is a component tour. For fabrication or exact mechanical clearances, refer to the original hardware and manufacturer drawings.

The poster image is an assembled frame of the same scene and carries the same attribution.

The board tour follows the Eagle signal named `NEOPIX`. Its seven top-layer segments link pin 27 of `IC1` to pad 1 of `LED1`. The [footer routing artwork](wordmark-routing.svg) uses the top-layer tracks and via positions from the same Adafruit design and carries the same CC BY-SA 4.0 attribution.
