# Spatial Icons 3D

## Current version: 23

The arc is one-third flatter: the outer-slot height difference from the center
is reduced from approximately 100 to 67 pixels. Center position, perspective
sizes/brightness/angles, entry timing and button-only controls are unchanged.
Entry and exit still extend along the same curve beyond the screen edges.

## Version 22 (historical)

Stronger perspective: center/inner/outer icons use 120/80/56 pixel images,
15/11/8 brightness levels, and 0/25/40 degree inward-facing angles. Slot
spacing contracts from 120 to 110 pixels. Labels fade with icon depth.
The center stays low and edge motion follows the full arc. Switching now
takes 1000 ms instead of 1200 ms, with entry starting at about 156 ms instead
of 258 ms. Button controls and disabled IMU are preserved.

## Version 21 (historical)

The center is lower again, with both sides rising progressively. The full arc
continues outside the screen for entry and exit, without a constant-height
edge segment. Button navigation and disabled IMU remain unchanged.

## Version 20 (historical)

Entry and exit continue along the same curved path beyond the outer slots.
The previous constant-height clamp is removed, so icons enter from below the
side edges and leave downward along the arc, clipped naturally by the screen.
The center-high layout, button navigation and disabled IMU remain unchanged.

## Version 19 (historical)

The arc is inverted: the selected center icon is highest, and the icons on
either side sit progressively lower. Entry/exit transitions follow this arc.
All other controls and visual settings remain unchanged from version 18.

## Version 18 (historical)

The five visible icons follow an upward-curving arc: the center is lower and
the sides rise progressively. Transitions follow the same curve rather than
straight segments. Edge entry/exit, button navigation, no IMU, and the title-free
layout are retained. The selected icon's elliptical pulse follows its new height.

## Version 17 (historical)

Head-motion navigation is removed: the plugin does not enable or read the IMU.
Button navigation is retained. The horizontal carousel is restored, with five
visible icons and a sixth (Music) entering as the opposite edge icon exits.
The selected icon is enlarged at the center, with two smaller icons on each
side. The top title remains removed, as do arrows, backing cards and floor lines.

## Version 16 (historical)

Five fixed icons (News, Record, Navigate, Prompter and Translate) rotate on a
closed ellipse entirely inside the screen. Music is no longer in the carousel.
All five stay visible throughout each step; none enter or leave at the edges.
Depth controls position, size and brightness, with the selected icon at the
front center. Buttons and raw-IMU head turns retain their previous behavior.
The head-turn threshold is now 60 native units (previously 90), quiet rearming
is 150 ms (previously 250), and cooldown is 650 ms (previously 900).
Two consecutive samples and horizontal dominance are still required. Head
motion is not queued during animation. Hardware sensitivity remains to be tested.
There are still no arrows, top title, rectangular backing or floor grid.

The notes below describe earlier versions, not the current layout.

Version 15 adds optional raw-IMU head-turn navigation: left selects the previous
icon and right selects the next. It polls the cached sample every 50 ms using
the SDK IMU example's horizontal axis (`gyro_raw[0] - gyro_raw[1]`). Two
consecutive horizontal-dominant samples of magnitude >=90 trigger one step.
Rearming requires 250 ms below 35 on both horizontal and vertical motion,
a 900 ms cooldown, and a finished animation. These are native sensor units,
not angles; physical-device sensitivity and direction need validation.
Motion during animations/call overlays is not queued. Suspend/stop disables
IMU; start/resume enables raw sampling only, without gesture subscriptions.
Missing capabilities, enable failures or unavailable samples preserve button
controls. The five-icon layout is unchanged and the top title is removed.
No phone companion is needed.

A glasses-only port of the user's `lvgl-3d-preview` desktop LVGL carousel.
Six icons (News, Recording, Navigation, Words, Translation, Music) demonstrate
depth using perspective artwork, relative scale, layered positioning, shadows,
and a full turn on arrival. These are visual demo icons, not functional apps.
Version 3 renders textured solid cards with real-time Y-axis rotation and
perspective projection. It is not the original detailed per-icon mesh: the sides
are flat and the rear reuses a darkened front texture.
This is monocular depth rendering, not binocular stereoscopic rendering or
head-tracked spatial anchoring.

Version 6 preserves the carousel geometry, label positions and controls while
increasing card thickness from 16 to 28 model units. Side-wall gradients,
thin front-edge highlights and a darker rear strengthen the depth cues. No
additional texture frames or image buffers are introduced.

Version 7 replaces the capsule-shaped footers with generated elliptical G4
shadows. The center-to-edge gradient and upper highlight add depth; transparent
corners expose the floor. Six bounded 108 x 24 buffers add 8,160 bytes of static
RAM. Shadows sit below the labels, which retain their existing positions.

Version 8 restores the original 16-unit card thickness while retaining the
side gradients, edge highlights, elliptical shadows and localized labels.

Version 9 removes the front outline and bright side rim, while retaining the
dark card backing and original thickness. Bilinear texture sampling and a
one-pixel silhouette fade reduce rotation jaggies without adding frame assets
or another framebuffer. This costs additional per-pixel work; physical-device
smoothness must still be checked.

Version 10 removes the rectangular backing and side walls entirely. Zero-valued
texture pixels stay transparent through the indexed palette. Front/back textures
still rotate with perspective, but the result is a cutout plane, not an extruded
icon mesh; it becomes invisible exactly edge-on. Elliptical foot shadows, label
positions and locale behavior are unchanged. This experiment does not establish
whether physical display grayscale reproduction caused the reported banding.

Version 11 extrudes only the nonzero icon contour by six model units. Boundary
segments (including holes) are extracted at asset-build time and rotated into
side-wall triangles at runtime; there is no rectangular backing. A reusable
144 x 144 byte depth buffer hides rear edges behind front pixels. Static RAM
is approximately 95 KiB, below the SDK's 100 KiB gate but with less headroom;
Host memory and real-device performance still need hardware validation.
The horizontal/vertical floor grid is removed. Labels, elliptical foot shadows
and the temporary elliptical rotation pulse remain.

Version 12 retains Q4 projected vertices and uses 2 x 2 subpixel coverage for
side-wall quads, blending partial edge pixels instead of snapping bright walls
to whole pixels. Quads are rasterized directly to avoid a visible internal
triangle seam. Thickness, transparent surroundings and the grid-free layout
are unchanged; no additional image or depth buffers are allocated.

Version 13 shows four icons across the screen, with the selected icon enlarged
in the second slot from the left. The other three icons retain their depth pose.
Both on-screen arrow hints are removed; single-click and directional-key
navigation still work. The edge handoff keeps four visible objects during
transitions and the rotation pulse follows the new selected-slot position.

Version 14 shows five icons: the enlarged selection is centered, with two
smaller icons on each side. Outer icons are slightly smaller and farther back.
Both directions hand off the sixth icon at the edge while keeping five objects
visible. On-screen arrows and the floor grid remain absent.

## Run

From the repository root:

```sh
python GlassSDK/build.py build --example spatial_icons
```

Select **Spatial Icons 3D** in Desktop Studio's glasses selector. Clear/disable
the phone component: no phone plugin, network connection or Bluetooth message
service is required. The GMP and matching review attachments are generated in
`GlassSDK/build-host/.build/spatial_icons/`.

Requires Host LVGL API 1.1 image support and a display at least 300 x 175.
The reference composition is 600 x 350; smaller screens scale down, larger
screens center the composition without increasing its memory allocation.
Chinese captions use the Host font. Firmware must include those glyphs.

## Language

Version 5 follows the Host UI locale: `zh`, `zh-*` and `zh_*` (case-insensitive
language prefix) use Simplified Chinese; other locales use English. Missing or
failed locale APIs also fall back to English. The title and all six icon names
are localized. Locale changes are checked once per second and after resume;
call UI defers label updates until the plugin display is restored. No extra
language button or phone companion is required. The catalog name remains
`Spatial Icons 3D` in both languages.

| Input | Action |
| --- | --- |
| Single click | Next icon |
| Left / Right, Page Up / Page Down | Previous / next icon |
| Double click while settled | Replay the center icon's turn |
| Long press, Very long press, Back / Home | Exit |

Directional controls use the SDK's cooked button events (including supported
HOGP directional keys). Rapid inputs queue at most five additional steps.
Suspending pauses animation. Stop cancels animation and cleans the UI; restart
returns to News. Telephone UI takes display priority where the system-events
extension is supported. Older firmware without that extension still starts.

## Rendering and resource budget

The port uses only the public Host LVGL table. No desktop LVGL library, PNG
decoder, OS window or LVGL timer is included. `on_loop` drives transitions at
up to 25 redraws/second, and idle frames do not regenerate images. The floor is
drawn with lines instead of a full-screen image. Rotation uses continuous integer
degree angles, interpolated sine/cosine, and perspective ray/box intersection.
LVGL displays the calculated image; it does not calculate the 3D geometry.

Only six front textures are stored, normalized to 96 x 96, quantized to 4-bit
grayscale and losslessly LZ encoded. No pre-rendered rotation frames remain.
At runtime at most five icons are visible; six persistent bounded image buffers
keep borrowed LVGL image data valid. The maximum center sprite is 144 x 144.
Bilinear texture sampling smooths the 96 x 96 source artwork during rotation.
Geometry uses fixed-point arithmetic without a float library or a depth buffer;
the two vertical face intersections are computed once per image column.
The single-green display supplies the output color.

Version 3 build: approximately 15 KiB Flash, 67 KiB static RAM, maximum individual
function stack frame 304 bytes. These figures exclude Host LVGL allocations and
total call-stack usage; passing build gates is not a real-device performance test.
The GMP is approximately 16 KiB (version 2 was 155 KiB). Installation limits and
remaining device cache capacity must be checked separately from SDK build limits.

## Asset provenance and regeneration

`spatial_assets.h` contains artwork converted from the user's local
`lvgl-3d-preview/src/artwork.c` (front artwork only). It is included as
source so building does not depend on that separate desktop project. To recreate
it with Python and Pillow:

```sh
python GlassSDK/examples/spatial_icons/tools/import_artwork.py /path/to/lvgl-3d-preview
```

No desktop fonts or runtime are redistributed. Asset ownership/licensing should
be confirmed before public publication; this task does not publish the demo.

## Tests

```sh
python -m unittest discover -s GlassSDK/tests -p test_spatial_native.py
```

Set `CC` to a native C compiler if needed. The test exercises all six compressed
textures, projection at every integer angle from -360 to 360 at four sizes,
buffer canaries, full-turn equivalence, nonzero edge-on thickness,
both movement directions, wraparound, input queue bounds, call-UI
yielding, unsupported image APIs, suspend/resume, partial startup cleanup,
image-update failure, exit, and stop/restart. Physical glasses must still verify
visual smoothness, display brightness and actual button routing.
