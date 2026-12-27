export function isSupportedVersion(
  app: string,
  protocol: number,
  supported: { appVersions: readonly string[]; runtimeProtocol: number },
): boolean {
  return supported.appVersions.includes(app) && protocol === supported.runtimeProtocol
}
