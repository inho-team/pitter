# Supplemental license texts

These texts come from [SPDX License List 3.26.0](https://github.com/spdx/license-list-data/tree/v3.26.0/text), with trailing spaces removed. They cover reviewed crate versions that omit the text or publish broken links. The generator uses the Apache option where available.

The MIT attributions follow [iKeySort at the published revision](https://github.com/iShape-Rust/iKeySort/blob/10a9a72f0cdae785dd2185896eed138b09945515/LICENSE) and [malloc_buf](https://github.com/SSheldon/malloc_buf/blob/master/LICENSE). [block](https://github.com/SSheldon/rust-block) declares MIT and its author in the manifest without a year.

Run `node --test packages/video-engine/scripts/notices.test.mjs` from the repository root after updates. Review missing licenses against the upstream source before adding a version-specific supplement in `scripts/notices.mjs`. The desktop packaging hook compares the installed resources with a fresh generation from the locked dependency tree.
