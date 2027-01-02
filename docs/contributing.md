# Report a problem or propose a change

[Documentation](README.md) · [Build and maintain Pitter](README.md#build-and-maintain-pitter)

Search [open and closed issues](https://github.com/inho-team/pitter-releases/issues?q=is%3Aissue) first. Add reproduction details to an existing report if the problem matches.

- For a bug, use the [bug report form](https://github.com/inho-team/pitter-releases/issues/new?template=bug_report.yml). Include the app version, platform, screen, steps, expected result, and actual result. Review [redaction guidance](bug-report-redaction.md). Remove personal data and secrets from text and attachments before posting.
- For a feature, [open an issue](https://github.com/inho-team/pitter-releases/issues/new) describing the task, what happens now, and what result you need. Include a short example with fictional data.

## Before preparing an external patch

Propose the change in an issue first. Open an external pull request only after a maintainer agrees in that issue. Link the agreement in your pull request and follow the review instructions in the issue. Agreement to review a proposal does not guarantee a merge. The [rights notice](../RIGHTS.md) reserves rights in original Pitter material. Publication grants no additional permission to copy, modify, or redistribute it. Rights under applicable law, GitHub's terms, and separate licenses remain unchanged. By submitting a pull request you agree to the [Contributor License Grant](../RIGHTS.md#contributor-license-grant).

## Preparing an authorized change

1. Branch from `main`. Follow [project rules](../AGENTS.md) and the [UI copy skill](../.agents/skills/ui-copy/SKILL.md). Use English for the change description and commits. Follow the existing locale process for translated UI.
2. Check the [notice index](../README.md#라이선스) for affected third-party material. Preserve the [trading engine designation](../engine/Cargo.toml). Check the [desktop release](desktop-release.md), [Windows Store](windows-store/README.md), and [mobile store](mobile-store/README.md) guidance for packaging changes.
3. Follow the [development guide](development.md) to run `pnpm check:static`, review the staged diff and run affected tests through the [pre-commit hook](../.githooks/README.md) or `pnpm test:affected --staged`. Run `gitleaks git --staged --redact` before committing. Use `type(scope): summary` for the commit subject.
4. Link the issue and record checks, results, and limits in the pull request. Follow any review instructions the maintainers gave for that change.
