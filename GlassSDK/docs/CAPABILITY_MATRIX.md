# Display application capability matrix

The plugin ABI models reusable hardware services, not LVGL widgets or existing
product applications. An application is assembled from the frozen core Host
table plus independently queried extensions.

| Application type | Plugin-side composition | Host services |
| --- | --- | --- |
| Breakout, Tetris, Jet Runner | game loop, collision, sprites, drawing | direct framebuffer, button/IMU, monotonic time, optional locale |
| Launcher, welcome, shortcut, system UI | layout, cards, icons, text | shared LVGL, device state, input, display control |
| Navigation, taxi | route/card renderer and phone protocol | LVGL, BT messages, IMU |
| Prompter, translation, subtitles | text layout/scrolling and phone protocol | shared LVGL, BT messages, IMU, display control |
| AI QA, meeting, voiceprint | application state machine and phone media protocol | LVGL, BT messages; authorized PhoneSDK capture uses the native recording stream |
| Phone-call UI | call state presentation and controls | LVGL, BT/system events; audio uses phone HFP |
| Head calibration | calibration state machine | LVGL, raw IMU, display control; calibration/storage remain privileged |
| Notifications/dashboard | card/layout modules and cached data | LVGL, BT, device state; persistent KV is not yet exposed |
| BLE accessory integration | standard/vendor service decoding owned by the plugin | optional native BLE GATT extension ID 6; scan/connect/discovery/read/write/subscribe and owned bond management |

Breakout additionally queries the optional [HOGP Input extension](INPUT.md)
(ID 4) for KEY/REL/ABS/TOUCH control. Without it, button/IMU controls remain
available; the extension does not change the core event ABI.

Fighter optionally queries [System UI notifications](SYSTEM_EVENTS.md) (ID 5)
to yield its framebuffer while telephone UI is visible. This notification does
not restrict drawing or change the core event ABI.

[Native BLE GATT](ABI.md#optional-native-ble-gatt) (ID 6) is separate from
phone application messages and HOGP input (ID 4). It requires the full extension
on the target firmware; a manifest or successful SDK build does not establish
availability. Current Desktop Studio support is not claimed. No PhoneSDK
Bridge method or new phone service/command ID is added.
Full metadata is cached only within a connection session. Optional ID `7`
adds one force-refresh call on the same client; it leaves ID `6` unchanged.
Optional ID `8` adds an accessory list including the marked App-bound HOGP
peer for GATT reconnect; it does not grant additional unpair permissions.
ID `8` v2 adds a separate list and explicit offline cleanup for BLE
accessory records the firmware can still verify despite missing ownership.
Use `gm_plugin_ble_bond_list_v2_get` to verify the version and size through
the original v1 slot before accessing either v2 function. An older Host can
support v1 without v2; neither the extension ID nor a generic OK proves v2.
Cleanup-only rows are not reconnect targets. Unverified records remain hidden;
this does not expose the global pairing table or a Classic unpair operation.

Per-pixel plugins lock a Host-owned GRAY_4 framebuffer slice and draw into it
directly; neither side allocates another framebuffer. Text uses LVGL labels,
rectangles use `obj_create` plus
background/border styles, and lines use the firmware-owned `line_create` and
`line_set_points` entries.

`graphics.framebuffer.lock(y, &surface)` returns the complete synchronization
slice containing `y`; its boundaries are Host-selected rather than ABI-fixed.
After direct drawing, `unlock(&dirty, false)` submits a non-final slice without
presenting it. A renderer then locks the next returned y range while SPI reads
the previous one, and passes `true` only for the final slice. This provides
temporal double buffering and one atomic presentation without holding or
allocating the whole screen twice.

Direct framebuffer access and LVGL have independent synchronization. Never
invoke LVGL between `framebuffer.lock` and `framebuffer.unlock`; the LVGL flush
path may need the same slice and a later LVGL redraw can replace overlapping
direct pixels. Use LVGL for normal UI. Use direct framebuffer access for a
specialized per-pixel screen, or use the two only in separate, non-overlapping,
non-nested phases.

For UI-heavy applications, `host->graphics.lvgl` calls the firmware's existing LVGL
through the required core drawing table. No LVGL engine, draw buffer, font or
timer loop is copied into the GMP. Small games and custom renderers can still
use the direct Host tile path when per-pixel access is required.

Localized plugins obtain the current BCP-47-style language tag through the
frozen core `locale_get` capability and keep their own translated strings.
This avoids coupling plugin binaries to firmware UI resources.

Factory testing, firmware/font OTA, raw flash access, charging control and
power-off are deliberately not exposed as Host services. GMP currently runs as
trusted native code without an MPU sandbox or package signature, so production
software must not install packages from an untrusted source.

Mic and speaker PCM are intentionally not part of the glasses plugin ABI.
Glasses plugins send control/state through Bluetooth business messages. Phone
plugins with `audio.capture` can use `gm.audio.openCapture()` to receive the
native glasses Opus stream; this is not an HFP-only capture contract. H5 playback is requested by the phone/WebView; the native Host/OS selects the
output route. The intended native Speak path uses HFP/SCO to the glasses speaker,
not a BLE Opus upload. The current Web SDK has no method that forces HFP routing.
See the [audio wire and routing contract](AUDIO_PROTOCOL.md).
See the [PhoneSDK audio API](../../PhoneSDK/docs/web-plugin/api-reference.md#native-glasses-audio).
