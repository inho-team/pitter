// Electron serializes this function into the document's main world. Keep it self-contained.
export function watchPasskeys(report: (pending: boolean) => void): () => void {
  const live = new Set<AbortController>()
  const cancel = () => {
    for (const job of live) job.abort(new DOMException('The request was cancelled.', 'NotAllowedError'))
  }
  if (typeof PublicKeyCredential === 'undefined' || typeof CredentialsContainer === 'undefined') return cancel
  PublicKeyCredential.isConditionalMediationAvailable = async () => false
  const query = PublicKeyCredential.getClientCapabilities
  if (query)
    PublicKeyCredential.getClientCapabilities = async () => {
      const flags = await query.call(PublicKeyCredential)
      return {
        ...flags,
        conditionalGet: false,
        conditionalCreate: false,
        hybridTransport: false,
        passkeyPlatformAuthenticator: !!flags.userVerifyingPlatformAuthenticator,
      }
    }
  for (const name of ['get', 'create'] as const) {
    const proto = CredentialsContainer.prototype
    const original = proto[name]
    if (typeof original !== 'function') continue
    Object.defineProperty(proto, name, {
      configurable: true,
      writable: true,
      value: async function (
        this: CredentialsContainer,
        options?: CredentialCreationOptions | CredentialRequestOptions,
      ) {
        const invoke = (arg: typeof options) => Reflect.apply(original, this, [arg])
        if (!options?.publicKey || ('mediation' in options && options.mediation === 'conditional'))
          return invoke(options)
        const controller = new AbortController()
        const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
        live.add(controller)
        try {
          if (live.size === 1) report(true)
          return await invoke({ ...options, signal })
        } finally {
          live.delete(controller)
          if (!live.size) report(false)
        }
      },
    })
  }
  return cancel
}
