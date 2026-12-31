# Phone location

Location comes from the **phone**, not a glasses GPS or a Bluetooth message.
Declare `{ "name": "location.foreground", "required": true }` in the current
manifest permission list. Both the App's plugin authorization and the phone's
system location permission are required. Location service must be enabled.

The current Android, iOS and OHOS App hosts support location while the App is
in the background or the phone is locked, provided the plugin page stays open.
Use the same `location.foreground` permission. There is no separate
`location.background` plugin permission.

Check `gm.runtime.getCapabilities()` for the available methods. Older hosts may
provide these methods only in the foreground. Test background behavior on the
target phone and App build.

## Methods

| Method | Parameters | Result |
| --- | --- | --- |
| `gm.location.getCurrentPosition(options?)` | Only `timeoutMs`, integer 1–60000; default 15000 | One `PluginPosition` |
| `gm.location.watchPosition(options?)` | Same options | `{ watchId: string }` after subscription preparation |
| `gm.location.clearWatch(watchId)` | Watch identifier returned by this runtime | `{ released: true }` |
| `gm.location.onPosition(listener)` | Event callback | Unsubscribe function |
| `gm.location.onError(listener)` | Event callback | Unsubscribe function |

Only one location operation is active per runtime: a second one-shot/watch
request returns `BUSY`. Unknown options, explicit null timeout, fractional or
out-of-range timeout are rejected. `clearWatch` is idempotent for an inactive or
nonmatching string ID; it does not cancel another runtime's watch.

## Position and events

| Field | Meaning |
| --- | --- |
| `latitude` | Finite number, -90 through 90 degrees |
| `longitude` | Finite number, -180 through 180 degrees |
| `accuracy` | Nonnegative accuracy in metres |
| `timestamp` | Unix epoch milliseconds |
| `coordinateSystem` | `WGS84` |
| `precision` | `precise`, `reduced`, or `unknown`; do not assume precise permission |

`location.position` contains `{ watchId, ...position }`.
`location.error` contains `{ watchId, error }`, where `error` is the Bridge error
object. A watch ID identifies the subscription; it is not a location timestamp.

```js
let watchId;
const offPosition = gm.location.onPosition(position => {
  // Subscribe first: a native event can arrive before watchPosition resolves.
  console.log(position.latitude, position.longitude, position.precision);
});
const offError = gm.location.onError(({ watchId, error }) => {
  console.error(watchId, error);
});
({ watchId } = await gm.location.watchPosition({ timeoutMs: 15000 }));
// When leaving the feature:
// await gm.location.clearWatch(watchId);
// offPosition(); offError();
```

The App ignores positions timestamped before the request or in the future.
`timeoutMs` limits the wait for the first valid position, not the interval
between updates. A timeout ends the operation. After the first fix, a watch
stays active even if the phone is stationary and the OS sends no new positions.
The App delivers at most one position per second, not a guaranteed update rate.

## Background location and cleanup

Obtain permission while the App is in the foreground. The App cannot prompt
for system location permission in the background. If that permission is missing,
the request fails with `SYSTEM_PERMISSION_DENIED` without showing a dialog.

| What happens | Effect on phone location |
| --- | --- |
| The user switches to another app or locks the phone, leaving the plugin page open | The plugin can call `getCurrentPosition` or start a watch. An existing watch continues even if the runtime reports `suspended`. |
| The user returns to the same active session | Keep the existing watch. Starting another operation while it is active returns `BUSY`. |
| The user leaves the plugin page, the host detaches or closes the runtime, or authorization is revoked | Location work stops. A canceled watch does not restart automatically. |

When the feature no longer needs location, call `clearWatch` and remove the
listeners. After a page reload or runtime replacement, register listeners again
and start a new watch if needed. Do not reuse the old watch ID or rely on a
final error event after the page closes or permission is revoked.

Desktop Studio and Browser Studio simulate location. Hiding the simulator page
cancels its watch; this does not reproduce phone lock-screen behavior.

## Errors

| Code | Meaning/action |
| --- | --- |
| `INVALID_REQUEST` | Fix the options or watch ID type |
| `BUSY` | Finish/clear the existing operation first |
| `PERMISSION_DENIED` | Plugin permission missing or revoked, or the plugin page is no longer attached (`NOT_FOREGROUND`) |
| `SYSTEM_PERMISSION_DENIED` | System permission denied or unavailable without a foreground prompt |
| `LOCATION_SERVICE_DISABLED` | Phone location service is off |
| `CAPABILITY_UNAVAILABLE` | Platform/source unavailable or prior cleanup failed |
| `TIMEOUT` | No first valid position within the deadline |
| `POSITION_UNAVAILABLE` | Invalid position, ended source stream or source failure |
| `RUNTIME_CLOSED` | Operation cancelled by runtime closure/replacement |

Session-token and stale-runtime checks also apply. Do not relabel every failure
as a Bluetooth timeout. See [runtime and lifecycle](runtime-and-lifecycle.md).
