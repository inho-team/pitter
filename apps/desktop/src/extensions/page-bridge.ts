/** Only extension pages receive this bridge. It is separate from the app window's extension manager. */
export type ExtensionPageBridge = {
  call(method: string, args: unknown[]): Promise<unknown>
  listen(fn: (event: string, ...args: unknown[]) => void): void
}
