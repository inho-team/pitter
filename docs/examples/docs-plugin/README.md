# Review a remote plugin before enabling it

This manifest is an installation example. Its address is a placeholder. It does not provide a live tool.

In Settings, open Plugins and choose the Git source. Paste the GitHub URL of this folder with a full commit hash in the address. Check the publisher, revision, file digest and server address before you approve. An approved plugin can make its tools available in chats when plugins are enabled. A tool call still requires an approval in chat.

To publish your own plugin, put a file named `pitter-plugin.json` at the repository root or in a folder. Change the name, publisher, ID, version and HTTPS server address. Keep credentials out of the file. For a public repository, use `owner/repository#revision` or a folder link of the form `https://github.com/owner/repository/tree/<40-character commit hash>/folder`.
