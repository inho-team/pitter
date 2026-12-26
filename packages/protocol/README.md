# Protocol imports

Use the matching domain entry point (for example, `@pitter/protocol/mail`) for domain types and schemas. Keep shared values such as `API_VERSION` and existing cross-domain callers on `@pitter/protocol` for compatibility. Import each symbol from only one entry point in a file.

When adding a module to `src/index.ts`, expose it through one domain in `src/domains/` or a direct entry in `package.json`. Run `pnpm --filter @pitter/protocol test` to verify coverage and runtime identity.
