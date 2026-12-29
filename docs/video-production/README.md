# Plan and review video production

[Documentation](../README.md) · [Build and maintain Pitter](../README.md#build-and-maintain-pitter)

Open [index.html](index.html) from disk. Search the [glossary](index.html#terms), follow the [nine stages](index.html#pipeline), or open the [prompt builder and drafts](index.html#playbook). The pages work offline. The checklist uses local browser storage. Opening external sources requires a connection.

Use `pitter skills get pitter-video-production` for planning, `pitter skills get pitter-script-review` for an evidence-based critique and `pitter skills get pitter-video` for rendering commands.

The HTML embeds the glossary, references and pipeline. [Source notices](NOTICE.md) describe attribution and link verification. Run `node --test docs/video-production/guide.test.mjs` to check snapshot consistency without fetching any URLs.

## Project files and Studio access

The server checks paths before invoking the video tools, including when a
queued render starts. Select a project by its episode JSON or model file.
Use absolute output paths inside its folder. Save a short as a separate JSON
file beside its episode so the short can reuse audio and assets without
parent references. Keep recordings and voice folders inside the project.

Use relative asset names. Do not use parent segments, links or absolute
asset names. A clip edit lives in a direct child of the original episode
folder and references assets relative to that original project. For a model,
the folder containing the source model bounds the GLB output.

A paired phone still needs proof of possession to obtain a single-use
Studio ticket. The resulting cookie expires after 30 minutes or when the
device is revoked. It permits browsing and preview only. Use a device
request for changes, exports, Unity actions and jobs. Ticket issuance does
not unlock administrative operations or grant write access.
