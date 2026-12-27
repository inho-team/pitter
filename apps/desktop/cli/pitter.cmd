@echo off
setlocal DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_REPL_EXTERNAL_MODULE="
set "NODE_USE_ENV_PROXY="
"%~dp0..\node\node.exe" "%~dp0pitter.mjs" %*
