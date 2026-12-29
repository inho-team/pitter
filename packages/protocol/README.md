# Protocol imports

[Documentation](../../docs/README.md) · [Implementation references](../../docs/README.md#implementation-references)

Use the matching domain entry point (for example, `@pitter/protocol/mail`) for domain types and schemas. Keep shared values such as `API_VERSION` and existing cross-domain callers on `@pitter/protocol` for compatibility. Import each symbol from only one entry point in a file.

When adding a module to `src/index.ts`, expose it through one domain in `src/domains/` or a direct entry in `package.json`. Run `pnpm --filter @pitter/protocol test` to verify coverage and runtime identity.

## API schema snapshots

From the repository root, run `pnpm api:schema` after exporting a Zod schema. The generator discovers runtime schemas through the package's root and domain exports, deduplicates identical re-exports and sorts by export name. There is no per-schema registry to edit. Commit [schema.json](schema/schema.json) and [the WebSocket message index](schema/messages.md) with the source change. Add a new WebSocket input union to `messages()` and update the table below when adding a transport. The index is generated from the same catalog for comparison with CLI skills and knowledge docs.

Run `pnpm api:schema --check` for a read-only regeneration and compatibility check. CI runs this separately from the protocol unit tests. It rejects stale artifacts, missing schemas or fields, type changes, removed enum values or union variants, newly required fields (including optional fields becoming required), and changed constraints it cannot classify safely. New schemas, optional fields, enum values and union variants are allowed. This is a structural check of Zod's generated vocabulary. It cannot prove that overlapping unions are disjoint or compare arbitrary equivalent JSON Schema rewrites.

[released.json](schema/released.json) represents the last Pitter release, initially seeded from the first checked-in catalog. The protocol package is private. Keep this file unchanged in feature PRs. For a Pitter release, run `pnpm api:schema --check` first, then `pnpm api:schema --release`, and include the resulting snapshot diff and release version in the release PR for review. Only that flag writes the baseline. CI checks a changed baseline against the current generation and checks the new contract against the first parent of the test merge when a baseline already exists. Preserve old contracts and introduce a new version for incompatible changes.

### Coverage for [#411](https://github.com/inho-team/pitter/issues/411)

The catalog maps export names to **standalone** JSON Schema Draft 2020-12 documents. Resolve local references such as `#` within the selected entry. It covers exported Zod values including shared settings and helpers. Route registration, HTTP verbs, authentication, status codes and handler behavior are outside the catalog. This table is a source audit, not an automated route discovery test.

| Surface | Included in the catalog | Outside the catalog |
| --- | --- | --- |
| HTTP `/api/v1` ([http.ts](../server/src/app/http.ts) and mounted routes) | Exported request and response models, e.g. POST `/hosts` parses `AddHostRequest` and GET `/hosts` returns an array of `HostSummary` | Array wrapper, inline bodies such as POST `/hosts/local`, and hand-built responses without exported Zod schemas |
| [WS /api/v1/ws](../server/src/app/ws.ts) | All `ClientMessage` input variants | The outbound `ServerMessage` union and type-only payloads have no runtime schema. Exported Zod payloads are checked separately. |
| [WS /api/v1/browser-ws](../server/src/browser/browser-ws.ts) | `BrowserScreenInput` | Binary frames and transport framing |
| [WS /api/v1/device-ws](../server/src/devices/device-ws.ts) | `DeviceInput`, `DeviceStatus`, `DeviceCopied` | Binary frames and session behavior |
| [WS /api/v1/screen-ws](../server/src/computer/screen-ws.ts) | `ScreenInput`, `ScreenStatus` | Forwarded daemon bytes and pause policy |
| [CLI /cli/v1](../server/src/cli/cli-access.ts) and [JSON output](../cli/src/run.ts) | Exported models such as `CliTicketCreate`, `CliTicketUpdate`, `CliTicket` and `CliSession` | CLI-local envelopes such as `One` and `Many`, output formatting and flags |

All entries describe **input to the parser**, including parsers for replies. For example, `AddHostRequest.name` retains its length bounds but `.trim()` does not appear. `PagePreview.imageDataUrl.catch(null)` emits `default: null` and remains required. JSON Schema does not perform Zod's recovery. Optional properties such as `HostSummary.reason` are omitted from `required`. Strict objects emit `additionalProperties: false`, while stripping unknown keys, custom refinements and transformations such as `previewUrl` still require runtime tests.
