# Spatial Icons 3D

A glasses-only port of the user's `lvgl-3d-preview` desktop LVGL carousel.
Six icons (News, Recording, Navigation, Words, Translation, Music) demonstrate
depth using perspective artwork, relative scale, layered positioning, shadows,
and a full turn on arrival. These are visual demo icons, not functional apps.
Version 3 renders textured solid cards with real-time Y-axis rotation and
perspective projection. It is not the original detailed per-icon mesh: the sides
are flat and the rear reuses a darkened front texture.
This is monocular depth rendering, not binocular stereoscopic rendering or
head-tracked spatial anchoring.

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
At runtime at most three icons are visible; six persistent bounded image buffers
keep borrowed LVGL image data valid. The maximum center sprite is 144 x 144.
Nearest-neighbor texture sampling trades some edge smoothness for bounded processing.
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
