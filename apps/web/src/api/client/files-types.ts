import type { PagePreview } from '@pitter/protocol'
import type { DictationHeard, HeldFile, SpeechChange, SpeechChangeResult, SpeechSetup } from '@pitter/protocol'
import type { TerminalFile, TerminalRunning } from '@pitter/protocol'
import type {
  AgentImage,
  AgentVisual,
  BaseRefs,
  CreatedWorktree,
  CreateWorktree,
  RemovalCheck,
  TidyCandidate,
  RemovedWorktree,
  RemoveWorktree,
  FileContent,
  FileEntry,
  CheckpointRequest,
  CheckpointResult,
  DiscardableChange,
  DiscardRequest,
  DiscardResult,
  GitAction,
  GitActionResult,
  GitBranch,
  GitCompare,
  GitComparePoints,
  CommitDraft,
  GitBlame,
  DiffEncodingOptions,
  GitDiff,
  GitHistory,
  GitStatus,
  CreatedReview,
  CreateReview,
  ReviewCheck,
  ReviewCheckDetails,
  ReviewCheckRequest,
  ReviewChecksRequest,
  ReviewDraft,
  ReviewStatus,
  ResolveConflictRequest,
  ResolveConflictResult,
  ChangeFileResult,
  CreateFileRequest,
  CreateFolderRequest,
  DeleteFileRequest,
  RenameFileRequest,
  FoundFiles,
  FoundText,
  SearchTextRequest,
  WriteFileRequest,
  FormatFileRequest,
  FormatFileResult,
  WriteFileResult,
} from '@pitter/protocol'

export interface FilesClient {
  git: {
    status(hostId: string, worktreeId: string): Promise<GitStatus>
    history(hostId: string, worktreeId: string, opts: { limit: number; all: boolean }): Promise<GitHistory>
    branches(hostId: string, worktreeId: string): Promise<GitBranch[]>
    commitDraft(hostId: string, worktreeId: string): Promise<CommitDraft>
    blame(
      hostId: string,
      worktreeId: string,
      path: string,
      knownHeadOid?: string,
      signal?: AbortSignal,
    ): Promise<GitBlame>
    diff(
      hostId: string,
      worktreeId: string,
      path: string,
      staged: boolean,
      encoding?: DiffEncodingOptions,
    ): Promise<GitDiff>
    /** Changes since diverging from the base branch. Without a base, uses the repository default. */
    compare(hostId: string, worktreeId: string, base?: string, upstream?: string): Promise<GitCompare>
    compareDiff(
      hostId: string,
      worktreeId: string,
      a: GitComparePoints & { path: string; oldPath?: string },
      encoding?: DiffEncodingOptions,
    ): Promise<GitDiff>
    /** Which of the given paths git ignores. */
    ignored(hostId: string, worktreeId: string, paths: string[]): Promise<string[]>
    checkpoints(hostId: string, request: CheckpointRequest): Promise<CheckpointResult>
    /** Changes that can be discarded, with their current state. The chosen ones are passed to discard as is. */
    discardable(hostId: string, worktreeId: string): Promise<{ files: DiscardableChange[] }>
    discard(hostId: string, a: DiscardRequest): Promise<DiscardResult>
    act(hostId: string, worktreeId: string, action: GitAction): Promise<GitActionResult>
    /** Resolves one conflict. */
    resolve(hostId: string, a: ResolveConflictRequest): Promise<ResolveConflictResult>
  }
  /** The PR and CI of the worktree branch. */
  review: {
    /** With fresh, the answer remembered by the device is not used. */
    status(hostId: string, worktreeId: string, fresh: boolean): Promise<ReviewStatus>
    draft(hostId: string, worktreeId: string, base: string): Promise<ReviewDraft>
    create(hostId: string, a: CreateReview): Promise<CreatedReview>
    checks(hostId: string, a: ReviewChecksRequest, fresh: boolean): Promise<{ checks: ReviewCheck[] }>
    check(hostId: string, a: ReviewCheckRequest): Promise<{ details: ReviewCheckDetails | null }>
    /** Reruns only the failed checks. */
    rerun(hostId: string, a: ReviewChecksRequest): Promise<{ count: number }>
  }
  /** Creating and removing worktrees. */
  worktrees: {
    move(
      hostId: string,
      input: import('@pitter/protocol').WorktreeMove,
    ): Promise<{ position: import('@pitter/protocol').BoardPosition | null }>
    pin(hostId: string, worktree: string, pinned: boolean): Promise<{ pinned: boolean }>
    /** Branches that can serve as the base of a new worktree. */
    refs(hostId: string, repoId: string, query: string): Promise<BaseRefs>
    create(hostId: string, w: CreateWorktree): Promise<CreatedWorktree>
    /** Worktrees that are merged and can be cleaned up. */
    resources?(host: string): Promise<import('@pitter/protocol').TidyResource[]>
    tidy?(host: string, item: import('@pitter/protocol').TidyResource): Promise<{ removed: boolean }>
    sizes?(host: string): Promise<{ name: string; bytes: number }[]>
    cache?(host: string, input: import('@pitter/protocol').CacheRequest): Promise<import('@pitter/protocol').CacheSize>
    merged(hostId: string): Promise<TidyCandidate[]>
    /** Checks what would be lost by removing it. */
    checkRemoval(hostId: string, worktreeId: string): Promise<RemovalCheck>
    /** Removes only if the state is still as checked. If it changed, returns the new state without removing. */
    remove(hostId: string, w: RemoveWorktree): Promise<RemovedWorktree | { state: 'changed'; check: RemovalCheck }>
  }
  /** Worktree files. */
  files: {
    preview?(
      hostId: string,
      worktree: string,
      path: string,
    ): Promise<import('@pitter/protocol').FileGrant & { url: string }>
    lease?(hostId: string, token: string, close: boolean): Promise<void>
    list(hostId: string, worktreeId: string, path: string): Promise<FileEntry[]>
    read(hostId: string, worktreeId: string, path: string): Promise<FileContent>
    /** Saves only if the file has not changed since it was read. */
    format(hostId: string, a: FormatFileRequest): Promise<FormatFileResult>
    write(hostId: string, a: WriteFileRequest): Promise<WriteFileResult>
    create(hostId: string, a: CreateFileRequest): Promise<ChangeFileResult>
    createFolder(hostId: string, a: CreateFolderRequest): Promise<ChangeFileResult>
    rename(hostId: string, a: RenameFileRequest): Promise<ChangeFileResult>
    /** Bypasses the trash. */
    remove(hostId: string, a: DeleteFileRequest): Promise<ChangeFileResult>
    /** Find by name. */
    find(hostId: string, worktreeId: string, query: string, signal: AbortSignal): Promise<FoundFiles>
    /** Find by content. */
    search(hostId: string, a: SearchTextRequest, signal: AbortSignal): Promise<FoundText>
  }
  linkPreview(hostId: string, url: string, signal: AbortSignal): Promise<PagePreview | null>
  /** One image in a chat answer. Arrives with local images filled in. */
  visual(hostId: string, sessionId: string, file: string, lang: 'ko' | 'en', signal?: AbortSignal): Promise<AgentVisual>
  /** One image attached to a message. The screen does not know paths on the device. */
  terminalImage(hostId: string, key: string, index: number, signal?: AbortSignal): Promise<AgentImage>
  chatImage(hostId: string, sessionId: string, itemId: string, index: number, signal?: AbortSignal): Promise<AgentImage>
  /** Uploads a file to attach in the terminal to that device and returns its path. */
  terminalFile(hostId: string, worktreeId: string | undefined, file: File): Promise<TerminalFile>
  /** Asks whether any program is running before ending it. */
  terminalRunning(hostId: string, terminalId: string): Promise<TerminalRunning>
  /** Renames the terminal. Empty text restores the original name. */
  renameTerminal(hostId: string, terminalId: string, title: string): Promise<void>
  /** Hands a file to attach in chat to the server. The returned id goes into the send request. */
  holdFile(file: File): Promise<HeldFile>
  /** Voice input. The device's orca turns sound into text. */
  speech: {
    manage(h: string, edit: SpeechChange, lang: 'ko' | 'en'): Promise<SpeechChangeResult>
    setup(hostId: string, lang: 'ko' | 'en'): Promise<SpeechSetup>
    /** Turns on dictation in the device's orca and uses this model. */
    use(hostId: string, modelId: string, lang: 'ko' | 'en'): Promise<SpeechSetup>
    download(hostId: string, modelId: string): Promise<void>
    start(hostId: string, a: { id: string; modelId?: string; worktreeId?: string }): Promise<void>
    chunk(hostId: string, a: { id: string; seq: number; audio: string }): Promise<DictationHeard>
    finish(hostId: string, id: string): Promise<{ text: string }>
    cancel(hostId: string, id: string): Promise<void>
  }
}
