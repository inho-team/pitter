import type { RefinePrompt, DraftEdit, DraftTarget, DraftLayers } from '@pitter/protocol'
import type { BrowserDocOpen } from '@pitter/protocol'
import type { ChatPermissions, ChangeChatPermission } from '@pitter/protocol'
import type { VisibilityState, VisibilityEdit } from '@pitter/protocol'
import type {
  BrowserAct,
  BrowserDownloadAct,
  BrowserFound,
  BrowserImport,
  BrowserImportDone,
  BrowserImportFail,
  BrowserImportSite,
  BrowserImportSource,
  BrowserMark,
  BrowserPage,
  BrowserPickStep,
  BrowserPermissionSet,
  BrowserPlace,
  BrowserPrefsPatch,
  BrowserProfile,
  BrowserSearch,
  BrowserServer,
  BrowserSitePermissions,
  BrowserVisit,
  BrowserScreenInput,
  BrowserScreenMessage,
  BrowserSend,
  PickedElement,
  HistoryQuery,
  HistoryResult,
  ToolChange,
  ToolPage,
  ToolData,
  QuickChange,
  QuickLibrary,
  CleanupReport,
  CleanupRules,
  CleanupDraft,
  CleanupPreview,
  LaunchDetailEdit,
  LaunchDetails,
  LaunchEdit,
  LaunchState,
  GitDefaults,
  GitDefaultsQuery,
  ActionCatalogQuery,
  ActionMenu,
  SetupPreview,
  SetupQuery,
  ProjectIntegrations,
  IntegrationQuery,
  SyncProjectFork,
  ProjectSyncResult,
  BindingEdit,
  HookState,
  EditHooks,
  ProjectActionQuery,
  ProjectActionEdit,
  ProjectActionState,
  ProjectChange,
  ProjectCatalog,
  ProjectDefaults,
  ProjectSettings,
  ProjectPreferences,
  HostPreferenceChange,
  TerminalShellInfo,
  ShellChoice,
  HostPreferenceState,
  PitterSettings,
  SettingsPatch,
} from '@pitter/protocol'

/** What the space screen WS gives: open, prompts and notices (JSON), images (binary), close (close code). */
export type BrowserScreenHandlers = {
  opened(): void
  message(m: BrowserScreenMessage): void
  frame(b: ArrayBuffer): void
  closed(code: number): void
}
export type BrowserScreenConnection = { send(m: BrowserScreenInput): void; close(): void }

export interface PreferencesClient {
  /** Pitter settings (shared by the local screen and the phone). */
  settings: {
    slots?(action?: import('@pitter/protocol').SlotAction): Promise<import('@pitter/protocol').SlotStatus>
    terminalShell(id: string): Promise<TerminalShellInfo>
    setTerminalShell(id: string, choice: ShellChoice): Promise<TerminalShellInfo>
    host(id: string): Promise<HostPreferenceState>
    history(id: string, query: HistoryQuery): Promise<HistoryResult>
    tools(id: string, page: ToolPage): Promise<ToolData>
    changeTool(id: string, change: ToolChange): Promise<ToolData>
    quick(id: string): Promise<QuickLibrary>
    changeQuick(id: string, change: QuickChange): Promise<QuickLibrary>
    cleanupReport(id: string): Promise<CleanupReport>
    cleanup(id: string): Promise<CleanupRules>
    previewCleanup(id: string, draft: CleanupDraft): Promise<CleanupPreview>
    saveCleanup(id: string, draft: CleanupDraft): Promise<CleanupRules>
    chatPermissions(id: string): Promise<ChatPermissions>
    changeChatPermission(id: string, edit: ChangeChatPermission): Promise<ChatPermissions>
    launchDetails(id: string, agent: string): Promise<LaunchDetails>
    changeLaunchDetails(id: string, input: LaunchDetailEdit): Promise<LaunchDetails>
    launch(id: string, agent?: string, refresh?: boolean): Promise<LaunchState>
    changeLaunch(id: string, change: LaunchEdit): Promise<LaunchState>
    gitDefaults(id: string, query: GitDefaultsQuery): Promise<GitDefaults>
    actionCatalog(id: string, query: ActionCatalogQuery): Promise<ActionMenu>
    setupPreview(host: string, query: SetupQuery): Promise<SetupPreview>
    integrations(host: string, input: IntegrationQuery): Promise<ProjectIntegrations>
    changeBinding(
      host: string,
      input: BindingEdit,
    ): Promise<Pick<ProjectIntegrations, 'ghAccount' | 'defaultJiraProject' | 'upstream'>>
    syncFork(host: string, input: SyncProjectFork): Promise<ProjectSyncResult>
    visibility(host: string, id?: string): Promise<VisibilityState>
    changeVisibility(host: string, edit: VisibilityEdit): Promise<VisibilityState>
    projectHooks(host: string, id: string): Promise<HookState>
    changeHooks(host: string, edit: EditHooks): Promise<HookState>
    projectAction(id: string, query: ProjectActionQuery): Promise<ProjectActionState>
    changeAction(id: string, edit: ProjectActionEdit): Promise<ProjectActionState>
    refinePrompt(input: RefinePrompt): Promise<string | null>
    templates(target: DraftTarget): Promise<DraftLayers>
    saveTemplate(edit: DraftEdit): Promise<DraftLayers>
    projects(id: string): Promise<ProjectPreferences[]>
    projectCatalog(host: string): Promise<ProjectCatalog>
    projectSettings(host: string, project: string): Promise<ProjectSettings>
    saveProjectDefaults(host: string, project: string, values: ProjectDefaults): Promise<ProjectDefaults>
    registerProject(host: string, path: string): Promise<{ id: string }>
    removeProject(host: string, project: string): Promise<{ id: string }>
    changeProject(id: string, change: ProjectChange): Promise<ProjectPreferences>
    changeHost(id: string, change: HostPreferenceChange): Promise<HostPreferenceState>
    get(): Promise<PitterSettings>
    patch(p: SettingsPatch): Promise<PitterSettings>
  }
  /** My browser tabs (desktop app only). The changed list arrives as browser.changed. */
  browser: {
    /** at is where it was opened. Used to choose when each project or worktree has its own profile. */
    open(url: string, at?: BrowserPlace): Promise<BrowserPage>
    /** Previews a worktree file in a new tab. */
    openDoc(doc: BrowserDocOpen): Promise<BrowserPage>
    createProfile(name: string): Promise<BrowserProfile>
    renameProfile(id: string, name: string): Promise<void>
    /** Also removes the saved logins and that profile's tabs. */
    deleteProfile(id: string): Promise<void>
    /** Reopens the current address in another profile. */
    switchProfile(pageId: string, profile: string): Promise<void>
    /** typed: text from the address bar. Searches if it is not an address. */
    /** host: the device of the worktree being viewed. localhost addresses open on that device. */
    navigate(id: string, url: string, typed?: boolean, host?: string): Promise<void>
    /** Forward, stop, find, zoom and so on. Find returns the number of matches. */
    act(id: string, a: BrowserAct): Promise<Partial<BrowserFound>>
    /** Reopens the last closed tab. */
    reopen(): Promise<BrowserPage | null>
    history(q: string, limit: number): Promise<BrowserVisit[]>
    /** Without an address, clears everything. */
    forget(url?: string): Promise<void>
    setSearch(engine: BrowserSearch): Promise<void>
    setPrefs(p: BrowserPrefsPatch): Promise<void>
    /** Frequently visited places. */
    top(): Promise<BrowserVisit[]>
    /** Site icon (image address). undefined if there is none. */
    icon(url: string): Promise<string | undefined>
    permissions(): Promise<BrowserSitePermissions[]>
    setPermission(p: BrowserPermissionSet): Promise<void>
    /** Clears cookies and stored data for all sites. */
    clearData(profile?: string): Promise<void>
    /** Other browsers installed on this Mac. */
    importSources(): Promise<BrowserImportSource[]>
    importSites(source: string, profile: string): Promise<{ sites: BrowserImportSite[]; failed?: BrowserImportFail }>
    import(a: BrowserImport): Promise<BrowserImportDone>
    /** Imports the text of a cookie JSON file into a profile. */
    importFile(text: string, into: string): Promise<BrowserImportDone>
    /** Which of these ports serve web pages. */
    servers(ports: number[]): Promise<BrowserServer[]>
    download(id: string, a: BrowserDownloadAct): Promise<void>
    back(id: string): Promise<void>
    /** Reloads. Opens the tab if it is asleep. */
    reload(id: string): Promise<void>
    close(id: string): Promise<void>
    /** Takes a tab lent to a phone back into this computer's window. */
    reclaim(id: string): Promise<void>
    /** Ends an agent space. Its pages and cookies disappear. */
    finishSpace(id: string): Promise<void>
    /** Takes over an agent space to operate it directly. With remote, operates through screen streaming. */
    takeSpace(id: string, remote?: boolean): Promise<void>
    /** Attaches to the screen stream of a space's page. Input is heard only while taken over remotely. */
    watch(pageId: string, handlers: BrowserScreenHandlers): BrowserScreenConnection
    /** Gives it back. With saveSite, saves that site's login to my browser. */
    returnSpace(id: string, saveSite?: string): Promise<void>
    /** Answers a request seen on screen. */
    answerSpace(id: string, ask: string, allow: boolean): Promise<void>
    /** Lets the user pick an element on the page. null if it ends without a pick. Cancelled through signal. */
    pick(id: string, signal: AbortSignal, copy?: boolean): Promise<PickedElement | null>
    /** The element outside or inside the picked one. null when there is nowhere further to go. */
    pickStep(id: string, step: BrowserPickStep): Promise<PickedElement | null>
    /** Changes the numbers on the page. */
    mark(id: string, marks: BrowserMark[]): Promise<void>
    /** Sends the picked elements and the message to a chat. */
    send(m: BrowserSend): Promise<void>
    /** Deletes logins that cannot be opened and starts saving anew. */
    resetLogin(): Promise<void>
  }
}
