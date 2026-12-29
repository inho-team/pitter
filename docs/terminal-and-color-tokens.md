# Terminal dependencies and inline colors

The web terminal reads xterm's internal Kitty keyboard flags and IME composition state in
`apps/web/src/terminal/terminal-keys.ts`. Keep the tested 6.1 beta and its matching add-ons
pinned together while those fields are private. A core downgrade or a floating beta can
silently revert key handling. The mobile WebView uses the same core and fit add-on.
When changing either pin, regenerate the embedded page with
`pnpm --filter @pitter/mobile build:terminal` and check composition, Kitty keys,
resize, search, links, image rendering and wide characters before updating both clients.

Inline layout stays in components. The color sources for the web and phone are:

| Surface | Color source |
| --- | --- |
| Web drawers, dialogs, sheets, menus and floating controls | Scrim and shadow properties in `apps/web/src/theme/tokens.css` |
| Destructive buttons and workflow feedback | Skin badge foreground and background, and red text |
| Remote video, device frames, QR codes and avatar lettering | Fixed pairs in the web theme or mobile `FIXED` tokens, independent of the surrounding theme |
| Phone recovery screens, previews and logo | Mobile `FIXED` colors, available before a theme provider mounts |
| Phone usage bars | The current palette's line, action-needed and done colors |

The inline color test in `apps/web/test/inline-colors.test.ts` checks web components,
native components and file-based phone routes. It rejects hex, RGB and HSL literals
in inline styles, including native style arrays.
