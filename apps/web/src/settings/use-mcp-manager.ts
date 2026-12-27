import type { McpMode, McpPage as Page } from './mcp-mode.js'
import { McpFileAgent, McpOperation } from '@pitter/protocol'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useI18n } from '../i18n/index.js'
type Secret = { key: string; value: string; keep: boolean; saved?: boolean }

export type ManagerProps = {
  localHost?: boolean
  mode: McpMode
  page: Page
  close: (next?: Page) => void
  submit: (action: McpOperation) => Promise<Page>
}
export function useMcpManager({ localHost, mode, page, close, submit }: ManagerProps) {
  const { t } = useI18n()
  const [view, set] = useState(page)
  const [checking, setChecking] = useState<string>()
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [source, paste] = useState('')
  const [workspace, pick] = useState('')
  const item = 'item' in mode ? mode.item : undefined
  const [name, rename] = useState(item?.name ?? '')
  const [routed, route] = useState(false)
  const [address, write] = useState('')
  const [args, argumentsText] = useState('')
  const [replace, swap] = useState(false)
  const [secrets, rows] = useState<Secret[]>([])
  const [agent, select] = useState<(typeof McpFileAgent.options)[number]>()
  const { preview, login, details } = view
  const http = item?.transport === 'http'
  const target = { id: item?.id ?? '', name: item?.name ?? '' }
  async function run(action: McpOperation) {
    if (busy) return
    const input = McpOperation.safeParse(action)
    if (!input.success) {
      fail(t('settings.mcpInvalid'))
      return
    }
    fail('')
    if (action.op === 'check') {
      setChecking(action.token)
      set(page)
    }
    wait(true)
    try {
      const result = await submit(input.data)
      if (result.loginFailed) {
        write('')
        set(result)
        fail(t('settings.mcpExpired'))
        return
      }
      if (result.details) {
        rows(result.details.keys.map((k) => ({ key: k.key, keep: k.configured, saved: k.configured, value: '' })))
      }
      if (result.preview) rename(result.preview.servers.length === 1 ? result.preview.servers[0]!.name : '')
      if (
        result.found ||
        result.sessions ||
        result.restarted ||
        result.health ||
        result.details ||
        result.preview ||
        result.login
      ) {
        set(result)
        return
      }
      close(result)
    } catch {
      if (action.op === 'finish' || action.op === 'cancel') {
        write('')
        set(page)
      }
      fail(t('settings.mcpError'))
    } finally {
      setChecking(undefined)
      wait(false)
    }
  }
  const requested = useRef(false)
  const loadInitial = useEffectEvent(() => {
    if ((mode.op === 'sessions' || mode.op === 'discover') && !requested.current) {
      requested.current = true
      void run({ op: mode.op })
    } else if (mode.op === 'details' && !requested.current) {
      requested.current = true
      void run({ ...target, op: 'details' })
    }
  })
  useEffect(() => {
    loadInitial()
  }, [mode])
  const poll = useEffectEvent(submit)
  const finishLogin = useEffectEvent((next?: Page) => {
    if (!next || next.loginFailed) {
      set(next ?? page)
      fail(t(next ? 'settings.mcpExpired' : 'settings.mcpError'))
    } else close(next)
  })
  const autoToken = login?.routed ? login.token : undefined
  const activeLogin = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (!autoToken) return
    let live = true
    activeLogin.current = autoToken
    const next = async () => {
      try {
        const result = await poll({ op: 'waitLogin', token: autoToken })
        if (!live || activeLogin.current !== autoToken) return
        if (result.login?.token === autoToken) {
          timer = setTimeout(next, 500)
          return
        }
        activeLogin.current = undefined
        finishLogin(result)
      } catch {
        if (live && activeLogin.current === autoToken) finishLogin()
      }
    }
    let timer = setTimeout(next, 700)
    return () => {
      live = false
      clearTimeout(timer)
      if (activeLogin.current === autoToken) {
        activeLogin.current = undefined
        void poll({ op: 'cancel', token: autoToken }).catch(() => undefined)
      }
    }
  }, [autoToken])
  function patch(index: number, change: Partial<Secret>) {
    rows(secrets.map((s, i) => (index === i ? { ...s, ...change } : s)))
  }
  function cancel() {
    if (login) {
      activeLogin.current = undefined
      void run({ op: 'cancel', token: login.token })
    } else close()
  }
  return {
    mode,
    page,
    localHost,
    t,
    login,
    cancel,
    run,
    name,
    rename,
    item,
    busy,
    error,
    view,
    checking,
    setChecking,
    fail,
    source,
    paste,
    preview,
    workspace,
    pick,
    set,
    agent,
    select,
    target,
    address,
    write,
    routed,
    route,
    details,
    replace,
    swap,
    rows,
    secrets,
    http,
    args,
    argumentsText,
    patch,
  }
}
