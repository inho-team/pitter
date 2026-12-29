# Source notices

## Engine logos

The following logos come directly from [lobe-icons](https://github.com/lobehub/lobe-icons) via the npm package `@lobehub/icons-static-svg` 1.107.0.

- `src/agent/EngineMark.tsx` contains the Claude and OpenAI paths.
- `src/agent/engine-icons/glyphs.tsx` adapts the SVGs for Grok, OpenCode, GitHub Copilot, Kimi, Cursor, Hermes Agent, Goose, Kilo Code, Xiaomi MiMo, Qwen, Cline and Qoder to inherit the text color. OpenCode 2 and Qoder CLI China share their respective engines' marks.
- `src/agent/engine-icons/` contains the Antigravity, Gemini, Kiro, CodeBuddy, Devin, Meta (Muse) and DeepSeek (DeepSeek Harness) SVGs.

The other three marks in `glyphs.tsx` are scaled to a 24 × 24 viewBox and use the text color for their foregrounds.

- Auggie and Droid use `ProviderIcon-augment.svg` and `ProviderIcon-factory.svg` from [CodexBar](https://github.com/steipete/CodexBar/tree/4fe80b9893462a85ea3a472f76afdcba2d913a27/Sources/CodexBar/Resources).
- OMP uses [Oh My Pi’s icon.svg](https://github.com/can1357/oh-my-pi/blob/33ee0cb3c94fe5e0ed623d199b7e2e6ec551b90a/assets/icon.svg).

The logos are trademarks of their respective companies. They are used only to show which engine is meant. All three sources use the MIT license below.

```
MIT License

Copyright (c) 2023 LobeHub
Copyright (c) 2026 Peter Steinberger
Copyright (c) 2025 Mario Zechner
Copyright (c) 2025-2026 Can Bölük
Copyright (c) 2026 Stencil Labs, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Historical attribution for replaced engine logos

Earlier versions of `src/agent/engine-icons/` used logos from [Orca](https://github.com/stablyai/orca/tree/2bff2a6317e7cfbd7edc011fe96d4649975b696e) commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e`, the local reference used for the catalog described against `b052ccd`. The Orca MIT license below applies.

- `src/shared/agent-icons/` supplied the unmodified PNG files for aug, cline, codebuddy, cursor, devin, dsh, goose, hermes, kimi, kiro, mimo-code, muse, qoder-cn and qwen-code.
- `src/renderer/src/components/agent/icons/agent-icon-glyphs.tsx` supplied the Grok, OpenCode, OMP, GitHub Copilot and Kilocode glyphs. They were adapted to a 24 × 24 viewBox in `glyphs.tsx` and `kilo.svg`. The Copilot glyph is from Primer Octicons via Orca.
- `src/renderer/src/components/status-bar/accounts/provider-icons.tsx` supplied the Factory Droid glyph, scaled to a 24 × 24 viewBox in `droid.svg`.

## Orca terminal and chat navigation

The queue frame and the button layout of each row follow `native-chat/composer/tray/NativeChatComposerTrayStack.tsx`, `native-chat/appearance/native-chat-appearance.css` and `native-chat/queue/NativeChatQueuedMessageRowTools.tsx` from Orca commit `791edad3a279877609a19a0681a81b624ac031ad`. The send shortcut for the first message and the conditions for the send button on each row follow `shared/agent-session/view/structured-agent-session-queued-cards.ts` from the same commit.

Line wrapping per code block and the copy button were made with reference to `native-chat/markdown/code/NativeChatCodeBlock.tsx` and `native-chat/messages/actions/NativeChatCopyButton.tsx` from Orca commit `791edad3a279877609a19a0681a81b624ac031ad`. Syntax highlighting uses CodeMirror and Lezer, the same as the Pitter editor.

The heading, table and inline code styles in `src/agent/markdown.css` follow `native-chat/markdown/native-chat-markdown.css` and `comment-markdown/comment-markdown-element-renderers.tsx` from Orca commit `791edad3a279877609a19a0681a81b624ac031ad`. The MIT license below applies.

`src/renderer/src/components/terminal-pane/terminal-xterm-overrides.css` from Orca commit `791edad3a279877609a19a0681a81b624ac031ad` was ported to `src/terminal/terminal-xterm.css` and adapted to the Pitter terminal. The default fallback font order follows `src/shared/styles/monospace-font-family.ts` from the same commit. The MIT license below applies.

For the web composer, `src/shared/native-chat/input/composer/native-chat-markdown-{lines,list-items,line-edits}.ts` and the editing tests from Orca commit `791edad3a279877609a19a0681a81b624ac031ad` were ported to `apps/web/src/agent` and `apps/web/test`. The MIT license below applies.

The two default palettes come from `src/shared/terminal-themes/defaults.ts` in Orca (https://github.com/stablyai/orca) commit `791edad3a279877609a19a0681a81b624ac031ad`. The terminal settings and the jump to the latest chat message were implemented with reference to `pane-terminal-options.ts`, `native-chat-autoscroll.ts` and `NativeChatJumpToLatest.tsx` from the same commit. `terminal-pane/search/terminal-search-safe-find.ts`, `terminal-search-options.ts` and `src/shared/text/regex-escaping.ts` from the same commit were ported to `src/terminal/terminal-search.ts`. The annotation coordinate calculation and PNG generation code in `media/notes/native-chat-media-notes.ts` and `native-chat-media-notes-draw.ts` from the same commit were ported to `src/agent/image-notes.ts`. The reply quote handling in `native-chat-reply-quote.ts` and `native-chat-markdown-lines.ts` from the same commit was ported to `src/agent/reply.ts` and `src/agent/markdown-lines.ts`. The question rail, search result layout, match highlighting and relative time calculation in `src/agent/MessageRail.tsx` and `src/agent/RailPreview.tsx` were implemented with reference to `native-chat/viewport/rail` from the same commit. Text quoted from the terminal menu is handled in `src/agent/prompt-hidden-characters.ts` and `src/terminal/terminal-quote.ts`, based on `src/shared/text/prompt-hidden-characters.ts`, `native-chat-quote-selection.ts` and `selection-copy.ts` from the same commit. For the input mode reset, `buildProcessBoundaryGround` was ported from `src/shared/terminal/protocol/input-modes/terminal-mode-reset-profiles.ts` in the same commit to `src/terminal/input-modes.ts`. Copying terminal context and the fork draft were implemented in `src/terminal/session-context.ts`, based on `terminal-context-text.ts`, `terminal-line-applied-columns.ts`, `agent-session-context-budget.ts` and `agent-session-fork-context.ts` from the same commit. Moving split panes and its preview were implemented with reference to `lib/pane-manager/pane-layout/pane-drag-pointer.ts`, `pane-drag-reorder.ts` and `assets/terminal.css` from the same commit. The Orca MIT license below applies.

## orca chat screen

The text size, spacing, color ratios, tables and code styling of the chat body (`src/agent/markdown.css`) and the way tools are grouped and collapsed into one line (`src/agent/ToolLines.tsx`) were rewritten for Pitter after `src/renderer/src/components/native-chat` and `comment-markdown` in orca (https://github.com/stablyai/orca) commit `2bff2a6317e7cfbd7edc011fe96d4649975b696e`. The orca license is below.

```
MIT License

Copyright (c) 2026 Lovecast Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Geist

The approval card uses Geist 1.802 from [Vercel’s geist 1.8.2 package](https://registry.npmjs.org/geist/-/geist-1.8.2.tgz), file `dist/fonts/geist-sans/Geist-Variable.woff2` (SHA-256 `206f01ed08e05c98a51daa7472331c3c71bbb8c1f9d55ea8c70074f3c528a706`). This file is identical to the copy previously sourced from Orca `791edad3a27`. The original notice follows.

```
Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.

```

## Terminal search box font

The terminal search box uses the same unmodified [Geist font](#geist) as the approval card. [Geist-OFL.txt](src/theme/fonts/Geist-OFL.txt) reproduces the package’s `LICENSE.txt`, including the Vercel and basement.studio copyright notice and the SIL Open Font License 1.1.

## Material Icon Theme

The file tree uses selected [Material Icon Theme SVGs](https://github.com/material-extensions/vscode-material-icon-theme/tree/6531e9049c6e68d4f48ab568ef606ae95bf4c0de/icons) from `icons/*.svg` at commit `6531e9049c6e68d4f48ab568ef606ae95bf4c0de` in `src/git/file-icons/`. Expanded folders use the open path from `src/core/generator/folderGenerator.ts`. The name associations are adapted from `src/core/icons/`.

Brand marks belong to their respective owners and are used only to identify files and tools.

```
The MIT License (MIT)
Copyright (c) 2025 Material Extensions

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
