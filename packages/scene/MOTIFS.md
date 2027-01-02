# Browser overlay capture

Use the browser harness exported by `@pitter/scene` for HTML overlays. The native
`vengine-overlay` layers still draw directly. No episode field runs arbitrary HTML.

1. Use a disposable, offline browser context with a fixed viewport, device scale,
   fonts, locale and time zone. Deny navigation and external requests at the browser
   boundary. The script-only sandbox and CSP restrict resources and access to the
   parent, but do not prevent a frame from navigating itself or exhausting CPU.
   Never pass secrets. Apply a capture deadline outside the page.
2. Call `renderMotif(parent, html, {t, props, meta})` with a finite nonnegative time
   in milliseconds. Set the returned frame's dimensions before it loads. Await
   `ready`, capture the frame and call `dispose()` in a finally block. Create a new
   sample for every seek. A ready signal only indicates when to capture pixels.
3. Define `window.__motifRender = async (t, props, meta) => { ... }` in the overlay.
   Render from these inputs. The frame replays timers and animation frames at 60 Hz
   from zero, samples the exact target and seeks CSS and Web Animations. Date,
   performance.now and Math.random use a fixed epoch and seed. Replay stops after
   100,000 steps. Use inline assets, await image decoding and avoid wall-clock APIs
   outside this contract. GPU output and system fonts can vary across machines.

## Parameter panel

`mountMotifParameters(parent, html, defaults, {preview, commit, resize})` uses a
separate opaque frame. Pass only editable scalar defaults. The panel receives
`{type: 'init', props}` at load and `{type: 'propsChanged', props}` on host
`sync(props)`. Send `{type: 'preview', props}` during a gesture, then
`{type: 'commit', props}` with all changed fields on release. The host drops
unknown fields and refuses mismatched types. Resize messages carry an integer
`height` of 1–4096 pixels.

Preview updates share a single panel-local cache and flush at most once per
250 ms. Draw them in a temporary layer. Only the commit callback should write a
history entry. A commit clears pending previews and identical commits do nothing.
Call sync after undo or external edits and dispose when closing the panel.
