# Runtime Model and Lifecycle

The same Web plugin code can run in two hosts:

- App WebView: the H5 SDK uses the `MemoPluginBridge` JavaScript channel.
- Desktop Studio and PhoneSDK Browser Studio: the H5 SDK uses the parent-frame
  `postMessage` transport.

The Host uses a session token and runtime generation to isolate old pages.
After a page reload, requests and events from the previous generation must not
enter the new runtime.

The current lifecycle states are `starting`, `running`, `suspended`, `stopped`,
and `failed`. A plugin must handle suspension, resumption, disconnection, and
runtime reconstruction instead of assuming that its page remains resident.

On current App hosts, `suspended` alone does not mean a location watch has
stopped. If the plugin page stays open when the phone locks or the App moves
to the background, keep the active watch instead of starting another one on
resume. See [background location and cleanup](location.md#background-location-and-cleanup).
