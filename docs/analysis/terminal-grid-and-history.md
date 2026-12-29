# Terminal grid, observation and parent notes

## One output order

Each snapshot establishes the grid and resets the output offset to zero. The relay counts the UTF-8 bytes of each subsequent terminal.data payload. A terminal.size frame names that offset and the dimensions for the following bytes. Size frames and data share the same bounded replay list. A late viewer starts with the original snapshot, then replays the list in wire order. After overflow the next attach requests a fresh snapshot. The browser and the mobile WebView enqueue a resize callback between xterm writes. Mobile flushes its data batch at each boundary. A screen wait evaluates a replay only after drawing all its frames.

The daemon flushes output and publishes its existing resized event at the host resize boundary. SSH puts the resize and its notification in the same xterm queue as output. Orca keeps terminal.resizeForClient and the desktop viewport RPC. The adapter uses Orca fit events and acknowledged dimensions, coalescing identical grids. The offset is exact in the stream seen by Pitter. Orca does not expose an atomic PTY offset for its RPC, so the adapter cannot establish the byte position inside Orca before delivery.

A regular attach, human input, focus or resize claims control. An observer attach disables input, resize, restore and terminal mutations on that socket for the attachment. It is a viewing mode, not an account permission. A resumed attachment joins quietly until activation. Leaving releases control without promoting another viewer. PhoneFit retains its last-phone timer and keep-size preference. A desktop can see the current phone fit on joining, then reclaim desktop size on activity. Automatic replies do not claim control or mark drafts. The daemon itself answers startup DA1 and OSC 7501. The server validates complete terminal replies before bypassing draft accounting.

Keep Terminals.wanted for now. It records restoration intent and the last applied size for reconnects. A single applied grid cannot reconstruct the old desktop dimensions after the last desktop detaches, or a pending phone size while disconnected. Removing this state requires moving those responsibilities into a persistent per-terminal policy shared with PhoneFit. There is still only one size applied at a time.

## Reading output

Use `pitter terminal read krill:s1 --history --limit 200` for a daemon terminal. The server resolves a unique device, checks caller access and requests history without attaching or changing size. A daemon predating the history RPC reports unsupported. Orca terminals use Orca terminal.read tail for --history and its screen mode for --screen. Orca transcript, hook and scrape sources remain authoritative for conversation views. SSH history is unavailable.

The fixed screen-history fixture demonstrates that a normal serialized snapshot loses the first page after an alternate-buffer clear. The daemon therefore observes xterm before buffer switches, page clears, cursor homing, explicit scroll and resize. It joins wrapped rows using xterm cell widths and stitches suffix/prefix overlaps, including reverse scroll. It returns plain text without ANSI sequences. No synthetic page keys are sent. The retained page list is capped at 10,000 lines and 5 MiB of UTF-8 text. The read limit is 2,000 lines. The in-memory list can be rebuilt only from surviving log records after restart. Arbitrary in-place redraws and pages never emitted by an app cannot be recovered reliably. This is a screen history, not a conversation transcript.

## Opt-in child notes

On the local desktop, open a daemon terminal's context menu and select the running agent in the same worktree that should receive status notes. The tree shows the parent terminal ID beside the child. Use the same menu to unlink. Team runs create no implicit links. Links last for this daemon connection and are removed when the parent agent disappears. Cycles and chains over four edges are refused, including reparenting that would push a descendant over the limit.

Only transitions into blocked, done or error are delivered. Shell exit maps to done or error. The note contains a sanitized child ID and the state, with no program-supplied message or Enter key. Drafts gives human input priority for up to 60 seconds. A timeout, unlink or disconnect discards a pending note. Uncertain writes are never retried. Ordinary agent notifications still run independently.
