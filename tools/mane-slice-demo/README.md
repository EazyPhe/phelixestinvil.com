# Public Mane Slice dashboard demonstration

This portfolio demo reuses the Mane Slice production React dashboard, charts,
controls, preview workspace and GPU toolpath renderer from commit
`dd6a36766235d7aad398f956426d601b3cb30594` of
https://github.com/EazyPhe/grand-master-slice. `provenance.json` records original
source hashes and the hashes of the copied derivatives. The build refuses
unrecorded changes to that production component subset.

The public bridge derives from the project's isolated browser fixture. Its
generated 40-layer gear housing, file metadata, temperature readings, targets,
commanded fan history, printer states and actions exist only in memory. No
OctoPrint transport, live server bridge, WebSocket, serial port, camera or file
download/upload client is included. The HTML CSP disallows connections and
remote scripts. Upload permission is denied. A public source archive and all
licenses are included with the static export.

The 2D renderer is a source-shaped generated canvas adapter, not OctoPrint's
parser/renderer. It supports the production display controller's camera and
layer APIs, preserving the example command prefix while zooming, fitting and
resizing. Its travel/retraction sample and neighboring layers make the display
presets demonstrable. The installed application obtains actual geometry from
OctoPrint. This simulation does not verify physical movement, temperature,
printer behavior or print quality. Its hypothetical targets are examples, not
material or machine recommendations. Playback is accelerated and starts frozen
when the visitor prefers reduced motion.

The visitor can choose Printing, Paused, Idle, Disconnected and Error, scrub job
progress, freeze/resume or reset the example, and follow four optional tour tips.
On phones, the extra visitor controls and tips start collapsed in a native
details panel, leaving the dashboard more screen space. The generated-data and
no-printer labels and case-study link remain visible. Desktop controls stay open.
The production UI retains native-style pause/resume/start/cancel confirmations,
connection state, target drafts, charts, 2D/3D inspection, multiview, zoom and PNG
export. The Classic link explains the original interface rather than pretending
to include a server. Reset restores generated state; display preferences remain
in versioned browser storage until reset in Dashboard settings.

## Rebuild

The checked-in export at `src/demos/mane-slice/` lets ordinary website validation
and deployment continue without frontend dependencies. Rebuilds use Node.js,
the dependencies pinned in `package-lock.json`, and Python 3's standard library
for the reproducible corresponding-source ZIP. Run `npm ci` locally when a
toolchain is not already available, then `npm test` and `npm run build`.

For the existing project toolchain, set `MANE_SLICE_DEMO_TOOLCHAIN` to its
`node_modules` directory. Set `MANE_SLICE_DEMO_PYTHON` to the chosen Python
executable when it is not on PATH. All build scratch and child-process temporary
paths must be on M:. Set `TEMP`, `TMP`, `TMPDIR` to an owned M: directory and
`MANE_SLICE_DEMO_SCRATCH` to the desired M: scratch directory. The build clears
only this demo's generated static output directory and never the printer
project's build/output directories.

## Verification

`npm test` covers generated progress, scenario/freeze behavior, completion,
invalid inputs, upload denial, local source links, the connection-blocking CSP,
absence of transport code, and every component's provenance hash. Website
checks additionally validate links, assets, IDs and metadata. Test the built
demo with keyboard and touch, small phones, desktop, reduced motion, all five
scenarios, pause/resume, progress scrub, 2D/3D/multiview, zoom, target drafts and
the source download. Captures and QA logs stay outside the public source.

## License

The derivative remains GNU AGPL v3 or later. `LICENSE` preserves the full
license text; `THIRD_PARTY_NOTICES.txt` preserves the original dependency
notices. The export's `corresponding-source.zip` contains the complete demo
source, vendored components, tests, lockfile, build scripts and license records.
