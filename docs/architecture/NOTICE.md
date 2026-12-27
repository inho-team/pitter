# Architecture decisions and tradeoffs

Open [the offline guide](index.html) from disk or run `pitter skills get pitter-arch-review` for the review process. The 80 cards, 20 comparison matrices and 62 pitfalls describe choices in context. Reversibility ratings and recommendations are editorial judgments.

The [187 sources](data/refs.json) include 20 Pitter links based on [682cb30](https://github.com/inho-team/pitter/tree/682cb30). The [dated status record](data/url_verification.json) is a historical snapshot. The storage, transport, timeout and crate references were cross-checked against the video guide branch at 4fff119ee. Counts labeled 682cb30 refer to that snapshot.

Only titles and links identify external documents. Their authors retain their rights. Wikipedia contributors license article text under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The guide uses independent summaries. Pitter material follows [the repository rights notice](../../RIGHTS.md).

For a custom architecture decision record, edit a local copy of [adr.json](data/adr.json). Change the templates, field order, labels and preset text together. Run `node docs/architecture/refresh.mjs` to embed the edited records and update the script hash, then reopen the page. Use trusted local data only. The browser stores form entries locally.
