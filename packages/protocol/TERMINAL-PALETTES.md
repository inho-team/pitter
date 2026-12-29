# Terminal palettes

Pitter stores the picker names as preferences. The names and their order stay stable.
Each row in [terminal-palettes.ts](src/terminal-palettes.ts) supplies six surface colors
(background, foreground, cursor, cursor text, selection, selected text), then the
normal and bright ANSI banks. Both banks use black, red, green, yellow, blue,
magenta, cyan and white in that order.

## Color sources and adaptations

The links pin the input revisions. Pitter maps the swatches to terminal roles,
often repeating the six chromatic colors in both banks. Unless a theme supplies
a different pair, the cursor uses the foreground over the background and selected
text uses the foreground. Mixes interpolate each sRGB byte and round to the nearest integer.

| Saved name | Inputs and local choices |
| --- | --- |
| Ghostty Default Style Dark | [Ghostty ANSI](https://github.com/ghostty-org/ghostty/blob/7141f98deb36e7bc14d2786d6a5eacd0e009a7a4/src/terminal/color.zig), [defaults](https://github.com/ghostty-org/ghostty/blob/7141f98deb36e7bc14d2786d6a5eacd0e009a7a4/src/config/Config.zig). Mix 62% bright blue into the background for selection. |
| Builtin Tango Light | [base16/tango](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/tango.yaml) by @Schnouki. See the light conversion below. |
| Dracula | [base24/dracula](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base24/dracula.yaml) by clach04. Use the six bright chromatic swatches in ANSI order. |
| One Dark | [base16/onedark](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/onedark.yaml), [one_dark.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/one_dark.toml) for bright black, [cursor](https://github.com/mbadolato/iTerm2-Color-Schemes/blob/76947939522a9f595f907b032e9afc0f9ccdd3d1/ghostty/Atom%20One%20Dark). |
| Nord | [base16/nord](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/nord.yaml), [nord.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/nord.toml). Use base02 for selection. |
| Monokai | [base16/monokai](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/monokai.yaml) by Wimer Hazenberg. Use the foreground for the cursor. |
| Tokyo Night | [TokyoNight Night](https://github.com/folke/tokyonight.nvim/blob/590951094a8f0b422b17c45788500fd719de86aa/extras/ghostty/tokyonight_night). Repeat the normal chromatic colors in the bright bank. |
| Gruvbox Dark | [gruvbox_dark.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/gruvbox_dark.toml), [base16/gruvbox-dark-medium](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/gruvbox-dark-medium.yaml) for selection. |
| Catppuccin Mocha | [Mocha](https://github.com/catppuccin/palette/blob/07d02aa110ef9eb7e7427afca5c73ba9cf7f8ebd/palette.json). Use surface1 and surface2 for the blacks, subtext1 and subtext0 for the whites. |
| Solarized Dark | [base16/solarized-dark](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/solarized-dark.yaml) by Ethan Schoonover, modified by aramisgithub. Use base04 for text and base05 for selected text. |
| Material Dark | [base16/material](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/material.yaml) by Nate Peterson. Use black for ANSI 0 and base0A for the cursor. |
| Ayu Dark | [ayu_dark.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/ayu_dark.toml), [base16/ayu-dark](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/ayu-dark.yaml) for the cursor. Mix 22% bright blue into the background for selection. |
| Nightfox | [nightfox.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/nightfox.toml) by James Simpson. Use the text color for the cursor. |
| Kanagawa | [kanagawa_wave.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/kanagawa_wave.toml) by Tommaso Laurenzi. Use ANSI white for the cursor. |
| Rose Pine | [rose_pine.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/rose_pine.toml). Use the source cursor pair. |
| Everforest Dark | [base16/everforest-dark-medium](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/everforest-dark-medium.yaml) and [bg_visual](https://github.com/sainnhe/everforest/blob/755cfac99d7390ca5c23de120a5145267e73f496/autoload/everforest.vim). Use base04 for bright black. |
| Palenight | [base16/material-palenight](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/material-palenight.yaml) by Nate Peterson and [palenight.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/palenight.toml) for selection. Mix 15% white into base05 for text and use base0A for the cursor. |
| Horizon Dark | [Horizon](https://github.com/jolaleye/horizon-theme-vscode/blob/5ae91b6d49bf291e0a34c0a1cb277d9738aadd90/themes/horizon.json). Use the widget shadow, overview ruler match and terminal foreground for ANSI 0, 8 and 7. Text and bright white use neutral levels 224 and 240. |
| Night Owl | [night_owl.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/night_owl.toml) and the [editor cursor](https://github.com/sdras/night-owl-vscode-theme/blob/cc291eba7976b20d7c66bde6883c27b902196b07/themes/Night%20Owl-color-theme.json). Use the footer background for selection. |
| Slatewave | [Tailwind CSS v3.4.17](https://github.com/tailwindlabs/tailwindcss/blob/4f9f603e12b51cc53b8a09c7739b8f88c8eb87eb/src/public/colors.js). Use the Ghostty background, slate 200 text, teal 300 cursor and slate 700 selection. The banks use slate, rose/red, teal, amber, sky, violet, cyan and slate. |
| Solarized Light | [base16/solarized-dark](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/solarized-dark.yaml). Use base07, base03, base06 and base02 for background, text, selection and selected text. |
| One Light | [base16/one-light](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/one-light.yaml), red from [base24/one-half-light](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base24/one-half-light.yaml), [cursor](https://github.com/mbadolato/iTerm2-Color-Schemes/blob/76947939522a9f595f907b032e9afc0f9ccdd3d1/ghostty/Atom%20One%20Light). |
| Catppuccin Latte | [Latte](https://github.com/catppuccin/palette/blob/07d02aa110ef9eb7e7427afca5c73ba9cf7f8ebd/palette.json). Use subtext1 and subtext0 for the blacks, surface2 and surface1 for the whites. |
| GitHub Light | [github_light.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/github_light.toml) and the [editor cursor](https://github.com/primer/github-vscode-theme/blob/1e960fb071d57598692ffa72dad62edceb18b229/themes/light.json). Use ANSI black for text. Mix 22% bright blue into white for selection. |
| Rose Pine Dawn | [rose_pine_dawn.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/rose_pine_dawn.toml). Use bright black for the cursor. |
| Gruvbox Light | [gruvbox_light.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/gruvbox_light.toml), [base16/gruvbox-light-medium](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/gruvbox-light-medium.yaml) for selection. |
| Tokyo Night Light | [base16/tokyo-night-terminal-light](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/tokyo-night-terminal-light.yaml) and [base16/tokyo-night-light](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/tokyo-night-light.yaml) by Michaël Ball. Use the latter’s base08 and base0B for text and green. Scale terminal base06 to 55% for black. |
| Everforest Light | [base16/everforest-light-medium](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/everforest-light-medium.yaml) and [everforest_light.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/everforest_light.toml) for ANSI white. |
| Tango Dark | [base16/tango](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/base16/tango.yaml) by @Schnouki. Use black for the background and base03 for selection. |
| Homebrew | Pitter RGB construction below. The saved name selects a green-on-black theme. |
| Snazzy | [snazzy.toml](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/themes/snazzy.toml) and [Hyper Snazzy](https://github.com/sindresorhus/hyper-snazzy/blob/aed8086ec8629b7da9063ba96221015c6e4aaa80/index.js). Composite the selection at 20% opacity. |

### Pitter conversions

- **Builtin Tango Light** uses a white background, Tango base00 text and 57% base04 over white for selection. For legibility on white, scale Tango Dark ANSI entries 3, 6, 7, 10, 11, 12, 14 and 15 by 72%, 78%, 50%, 55%, 41%, 47%, 35% and 26% respectively.
- **Homebrew** uses pure green text over black and one-third green for selection. For red, green, yellow, blue, magenta and cyan, turn on the corresponding RGB channels at levels (153, 166, 178) or (229, 217, 229) for the bright bank. The neutral levels are 0, 191, 102 and 229 for ANSI 0, 7, 8 and 15.

### Changes from the previous picker

The following fields changed. Other fields retain their previous values.

| Name | Updated fields |
| --- | --- |
| Ghostty Default Style Dark | selectionBackground |
| Builtin Tango Light | foreground, cursor, selectionBackground, selectionForeground, yellow, cyan, white, brightGreen, brightYellow, brightBlue, brightCyan, brightWhite |
| Monokai | cursor |
| Tokyo Night | selectionBackground |
| Material Dark | cursor |
| Ayu Dark | selectionBackground |
| Everforest Dark | brightBlack |
| Palenight | foreground, cursor, selectionForeground, white |
| Night Owl | yellow |
| Slatewave | magenta, brightRed |
| GitHub Light | selectionBackground |
| Tokyo Night Light | black |
| Everforest Light | white |
| Homebrew | yellow, magenta, brightYellow, brightBlue, brightCyan |

## Provenance and notices

The previous tables credited Orca 2bff2a6, `src/shared/terminal-themes`,
Copyright (c) 2026 Lovecast Inc., [MIT License](../../docs/analysis/orca-settings/LICENSE).
The current tables use the sources above. The old picker served as the compatibility
reference for saved names, order and color comparisons.

The iTerm2 collection has separate [per-theme records](https://github.com/mbadolato/iTerm2-Color-Schemes/blob/76947939522a9f595f907b032e9afc0f9ccdd3d1/licenses.yml).
Only the Atom One Dark and Atom One Light cursors come from that collection.
Both entries identify Atom’s MIT license. The Tango and Homebrew rows use
the independent inputs described above.

### MIT notices

- [tinted-theming/schemes](https://github.com/tinted-theming/schemes/blob/6f92e2d42f1ecff784a7a7b2e1dc9da00a97b8b6/LICENSE) · Copyright (c) 2022 Tinted Theming (https://github.com/tinted-theming)
- [ghostty-org/ghostty](https://github.com/ghostty-org/ghostty/blob/7141f98deb36e7bc14d2786d6a5eacd0e009a7a4/LICENSE) · Copyright (c) 2024 Mitchell Hashimoto, Ghostty contributors
- [mbadolato/iTerm2-Color-Schemes](https://github.com/mbadolato/iTerm2-Color-Schemes/blob/76947939522a9f595f907b032e9afc0f9ccdd3d1/LICENSE) · Copyright (c) 2011 to Present Mark Badolato
- [atom/atom](https://github.com/atom/atom/blob/1c3bd35ce238dc0491def9e1780d04748d8e18af/LICENSE.md) · Copyright (c) 2011-2022 GitHub Inc.
- [catppuccin/palette](https://github.com/catppuccin/palette/blob/07d02aa110ef9eb7e7427afca5c73ba9cf7f8ebd/LICENSE) · Copyright (c) 2021 Catppuccin
- [sainnhe/everforest](https://github.com/sainnhe/everforest/blob/755cfac99d7390ca5c23de120a5145267e73f496/LICENSE) · Copyright (c) 2019 sainnhe
- [jolaleye/horizon-theme-vscode](https://github.com/jolaleye/horizon-theme-vscode/blob/5ae91b6d49bf291e0a34c0a1cb277d9738aadd90/LICENSE) · Copyright (c) 2018 Jonathan Olaleye
- [sdras/night-owl-vscode-theme](https://github.com/sdras/night-owl-vscode-theme/blob/cc291eba7976b20d7c66bde6883c27b902196b07/LICENSE.md) · Copyright (c) 2018 Sarah Drasner
- [tailwindlabs/tailwindcss](https://github.com/tailwindlabs/tailwindcss/blob/4f9f603e12b51cc53b8a09c7739b8f88c8eb87eb/LICENSE) · Copyright (c) Tailwind Labs, Inc.
- [primer/github-vscode-theme](https://github.com/primer/github-vscode-theme/blob/1e960fb071d57598692ffa72dad62edceb18b229/LICENSE) · Copyright (c) 2020 Primer
- [sindresorhus/hyper-snazzy](https://github.com/sindresorhus/hyper-snazzy/blob/aed8086ec8629b7da9063ba96221015c6e4aaa80/license) · Copyright (c) Sindre Sorhus <sindresorhus@gmail.com> (sindresorhus.com)
- [EdenEast/nightfox.nvim](https://github.com/EdenEast/nightfox.nvim/blob/4dacd3f0185a2227bdf3b6c0975a8f0bf87cac9a/LICENSE) · Copyright (c) 2021 James Simpson
- [rebelot/kanagawa.nvim](https://github.com/rebelot/kanagawa.nvim/blob/bb85e4bfc8d89b0e62c8fa53ccdd13d12e2f77b3/LICENSE) · Copyright (c) 2021 Tommaso Laurenzi
- [rose-pine/build](https://github.com/rose-pine/build/blob/1111ed6c610e13eeec99a5112aa937942f663b1d/LICENSE) · Copyright (c) mvllow
- [nordtheme/iterm2](https://github.com/nordtheme/iterm2/blob/233a2462e04e07a9676386a52dad0c2ff6666d72/license) · Copyright (c) 2016-present Sven Greb <development@svengreb.de> (https://www.svengreb.de)
- [altercation/solarized](https://github.com/altercation/solarized/blob/62f656a02f93c5190a8753159e34b385588d5ff3/LICENSE) · Copyright (c) 2011 Ethan Schoonover
- [dracula/xresources](https://github.com/dracula/xresources/blob/539ef24e9b0c5498a82d59bfa2bad9b618d832a3/LICENSE) · Copyright (c) 2016 Dracula Theme
- [morhetz/gruvbox](https://github.com/morhetz/gruvbox/blob/ef8864bb42bf244f0295d1c5a403b27e3d139695/package.json) by Pavel Pertsev (MIT).

```text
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

### Apache License 2.0

Pitter adapts colors from [Alacritty themes](https://github.com/alacritty/alacritty-theme/blob/52d05307d64d988e16678f98f876b54592c2777f/LICENSE) and [TokyoNight by Folke Lemaitre](https://github.com/folke/tokyonight.nvim/blob/590951094a8f0b422b17c45788500fd719de86aa/LICENSE). The table above records the changes.

```text
                              Apache License
                        Version 2.0, January 2004
                     http://www.apache.org/licenses/

TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

1. Definitions.

   "License" shall mean the terms and conditions for use, reproduction,
   and distribution as defined by Sections 1 through 9 of this document.

   "Licensor" shall mean the copyright owner or entity authorized by
   the copyright owner that is granting the License.

   "Legal Entity" shall mean the union of the acting entity and all
   other entities that control, are controlled by, or are under common
   control with that entity. For the purposes of this definition,
   "control" means (i) the power, direct or indirect, to cause the
   direction or management of such entity, whether by contract or
   otherwise, or (ii) ownership of fifty percent (50%) or more of the
   outstanding shares, or (iii) beneficial ownership of such entity.

   "You" (or "Your") shall mean an individual or Legal Entity
   exercising permissions granted by this License.

   "Source" form shall mean the preferred form for making modifications,
   including but not limited to software source code, documentation
   source, and configuration files.

   "Object" form shall mean any form resulting from mechanical
   transformation or translation of a Source form, including but
   not limited to compiled object code, generated documentation,
   and conversions to other media types.

   "Work" shall mean the work of authorship, whether in Source or
   Object form, made available under the License, as indicated by a
   copyright notice that is included in or attached to the work
   (an example is provided in the Appendix below).

   "Derivative Works" shall mean any work, whether in Source or Object
   form, that is based on (or derived from) the Work and for which the
   editorial revisions, annotations, elaborations, or other modifications
   represent, as a whole, an original work of authorship. For the purposes
   of this License, Derivative Works shall not include works that remain
   separable from, or merely link (or bind by name) to the interfaces of,
   the Work and Derivative Works thereof.

   "Contribution" shall mean any work of authorship, including
   the original version of the Work and any modifications or additions
   to that Work or Derivative Works thereof, that is intentionally
   submitted to Licensor for inclusion in the Work by the copyright owner
   or by an individual or Legal Entity authorized to submit on behalf of
   the copyright owner. For the purposes of this definition, "submitted"
   means any form of electronic, verbal, or written communication sent
   to the Licensor or its representatives, including but not limited to
   communication on electronic mailing lists, source code control systems,
   and issue tracking systems that are managed by, or on behalf of, the
   Licensor for the purpose of discussing and improving the Work, but
   excluding communication that is conspicuously marked or otherwise
   designated in writing by the copyright owner as "Not a Contribution."

   "Contributor" shall mean Licensor and any individual or Legal Entity
   on behalf of whom a Contribution has been received by Licensor and
   subsequently incorporated within the Work.

2. Grant of Copyright License. Subject to the terms and conditions of
   this License, each Contributor hereby grants to You a perpetual,
   worldwide, non-exclusive, no-charge, royalty-free, irrevocable
   copyright license to reproduce, prepare Derivative Works of,
   publicly display, publicly perform, sublicense, and distribute the
   Work and such Derivative Works in Source or Object form.

3. Grant of Patent License. Subject to the terms and conditions of
   this License, each Contributor hereby grants to You a perpetual,
   worldwide, non-exclusive, no-charge, royalty-free, irrevocable
   (except as stated in this section) patent license to make, have made,
   use, offer to sell, sell, import, and otherwise transfer the Work,
   where such license applies only to those patent claims licensable
   by such Contributor that are necessarily infringed by their
   Contribution(s) alone or by combination of their Contribution(s)
   with the Work to which such Contribution(s) was submitted. If You
   institute patent litigation against any entity (including a
   cross-claim or counterclaim in a lawsuit) alleging that the Work
   or a Contribution incorporated within the Work constitutes direct
   or contributory patent infringement, then any patent licenses
   granted to You under this License for that Work shall terminate
   as of the date such litigation is filed.

4. Redistribution. You may reproduce and distribute copies of the
   Work or Derivative Works thereof in any medium, with or without
   modifications, and in Source or Object form, provided that You
   meet the following conditions:

   (a) You must give any other recipients of the Work or
       Derivative Works a copy of this License; and

   (b) You must cause any modified files to carry prominent notices
       stating that You changed the files; and

   (c) You must retain, in the Source form of any Derivative Works
       that You distribute, all copyright, patent, trademark, and
       attribution notices from the Source form of the Work,
       excluding those notices that do not pertain to any part of
       the Derivative Works; and

   (d) If the Work includes a "NOTICE" text file as part of its
       distribution, then any Derivative Works that You distribute must
       include a readable copy of the attribution notices contained
       within such NOTICE file, excluding those notices that do not
       pertain to any part of the Derivative Works, in at least one
       of the following places: within a NOTICE text file distributed
       as part of the Derivative Works; within the Source form or
       documentation, if provided along with the Derivative Works; or,
       within a display generated by the Derivative Works, if and
       wherever such third-party notices normally appear. The contents
       of the NOTICE file are for informational purposes only and
       do not modify the License. You may add Your own attribution
       notices within Derivative Works that You distribute, alongside
       or as an addendum to the NOTICE text from the Work, provided
       that such additional attribution notices cannot be construed
       as modifying the License.

   You may add Your own copyright statement to Your modifications and
   may provide additional or different license terms and conditions
   for use, reproduction, or distribution of Your modifications, or
   for any such Derivative Works as a whole, provided Your use,
   reproduction, and distribution of the Work otherwise complies with
   the conditions stated in this License.

5. Submission of Contributions. Unless You explicitly state otherwise,
   any Contribution intentionally submitted for inclusion in the Work
   by You to the Licensor shall be under the terms and conditions of
   this License, without any additional terms or conditions.
   Notwithstanding the above, nothing herein shall supersede or modify
   the terms of any separate license agreement you may have executed
   with Licensor regarding such Contributions.

6. Trademarks. This License does not grant permission to use the trade
   names, trademarks, service marks, or product names of the Licensor,
   except as required for reasonable and customary use in describing the
   origin of the Work and reproducing the content of the NOTICE file.

7. Disclaimer of Warranty. Unless required by applicable law or
   agreed to in writing, Licensor provides the Work (and each
   Contributor provides its Contributions) on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
   implied, including, without limitation, any warranties or conditions
   of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
   PARTICULAR PURPOSE. You are solely responsible for determining the
   appropriateness of using or redistributing the Work and assume any
   risks associated with Your exercise of permissions under this License.

8. Limitation of Liability. In no event and under no legal theory,
   whether in tort (including negligence), contract, or otherwise,
   unless required by applicable law (such as deliberate and grossly
   negligent acts) or agreed to in writing, shall any Contributor be
   liable to You for damages, including any direct, indirect, special,
   incidental, or consequential damages of any character arising as a
   result of this License or out of the use or inability to use the
   Work (including but not limited to damages for loss of goodwill,
   work stoppage, computer failure or malfunction, or any and all
   other commercial damages or losses), even if such Contributor
   has been advised of the possibility of such damages.

9. Accepting Warranty or Additional Liability. While redistributing
   the Work or Derivative Works thereof, You may choose to offer,
   and charge a fee for, acceptance of support, warranty, indemnity,
   or other liability obligations and/or rights consistent with this
   License. However, in accepting such obligations, You may act only
   on Your own behalf and on Your sole responsibility, not on behalf
   of any other Contributor, and only if You agree to indemnify,
   defend, and hold each Contributor harmless for any liability
   incurred by, or claims asserted against, such Contributor by reason
   of your accepting any such warranty or additional liability.

END OF TERMS AND CONDITIONS

APPENDIX: How to apply the Apache License to your work.

   To apply the Apache License to your work, attach the following
   boilerplate notice, with the fields enclosed by brackets "[]"
   replaced with your own identifying information. (Don't include
   the brackets!)  The text should be enclosed in the appropriate
   comment syntax for the file format. We also recommend that a
   file or class name and description of purpose be included on the
   same "printed page" as the copyright notice for easier
   identification within third-party archives.

Copyright 2019-2023 indrajit
Copyright 2023-     The Alacritty Project

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

	http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```
