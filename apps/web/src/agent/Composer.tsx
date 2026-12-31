import { DraftTools } from './DraftTools.js'
import { PromptStarter } from './PromptStarter.js'
import { useComposer, type ComposerModel } from './use-composer.js'
import { undoTransfer, type ComposerProps } from './composer-draft.js'
export { useComposerDraft, type ComposerHandle, type ComposerProps } from './composer-draft.js'
import { DraftPreview, ComposerDetails } from './DraftPreview.js'
import { chatFontOf } from '../settings/appearance.js'
import { ImageMarks } from './ImageMarks.js'
import { ReplyPreview } from './ReplyPreview.js'
import { ImageViewer } from './ImageViewer.js'
import { lastNumber, nextImageName } from './image-notes.js'
import { ComposerActions } from './ComposerActions.js'
import { addFiles, Attachments, filesOf } from './Attachments.js'

function pickerHint(p: ComposerProps) {
  const commands = p.commands || p.builtins?.length
  if (p.people?.length) return commands ? 'agent.fullPlaceholder' : 'agent.skillPlaceholder'
  return commands ? 'agent.fileCommandPlaceholder' : 'agent.fileSkillPlaceholder'
}

function placeholder({ p, t, dragging }: ComposerModel) {
  if (dragging) return t('attach.drop')
  if (p.answerFirst) return t('question.answerFirst')
  if (p.compact) return t('agent.placeholder', { agent: p.agentName })
  if (p.starterStore) return t('starter.placeholder')
  const picks = p.files && (p.commands || (p.skills && (p.agent === 'claude' || p.agent === 'codex')))
  return picks ? t(pickerHint(p)) : t('agent.placeholder', { agent: p.agentName })
}

/** The composer (01-design-mockup section 4.2). The send shortcut does not apply while committing Hangul composition. */
export function Composer(props: ComposerProps) {
  const model = useComposer(props)
  const { p, dragging, setDragging, attach } = model
  return (
    <div
      style={{
        padding: 'var(--composer-padding, 8px 16px 16px)',
        maxWidth: 'var(--chat-width)',
        width: '100%',
        margin: '0 auto',
        boxSizing: 'border-box',
      }}
    >
      <div
        data-composer
        data-desktop={p.compact ? undefined : true}
        data-answer-first={(p.answerFirst && !model.text) || undefined}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(e) => {
          setDragging(false)
          if (!e.dataTransfer.types.includes('Files')) return
          e.preventDefault()
          attach(filesOf(e.dataTransfer))
        }}
        style={{
          position: 'relative',
          border: `1px solid ${dragging ? 'var(--accent)' : 'var(--chat-composer-line)'}`,
          borderRadius: 14,
          padding: p.compact ? '12px 10px 10px 16px' : 6,
          background: 'var(--chat-composer)',
          boxShadow: 'var(--composer-shadow)',
          display: 'flex',
          flexDirection: 'column',
          gap: p.compact ? 8 : 2,
        }}
      >
        {composerPreview(model)}
        {p.starterStore && (
          <PromptStarter
            store={p.starterStore}
            host={p.hostId}
            worktree={p.worktreeId}
            text={model.text}
            busy={model.sending}
            attachments={!!model.prompt.marks.length}
            onChange={(value) => {
              model.setText(value)
              p.onDraftInput?.()
              model.box.current?.focus()
            }}
          />
        )}
        {p.compact && <DraftTools model={model} />}
        {promptField(model)}
        {composerControls(model)}
      </div>
    </div>
  )
}

function promptField(model: ComposerModel) {
  const {
    p,
    t,
    text,
    prompt,
    settings,
    numbers,
    sending,
    box,
    commands,
    markdown,
    copySelection,
    suggestion,
    accept,
    escape,
    input,
    removeReference,
    controls,
    recall,
  } = model
  return (
    <div className="prompt-field">
      <textarea
        spellCheck={settings.nativeChatComposerSpellcheck}
        ref={box}
        {...commands.aria}
        onBlur={commands.dismiss}
        onSelect={(e) => {
          const field = e.currentTarget
          const a = field.selectionStart,
            b = field.selectionEnd
          const inside = (pos: number) => prompt.marks.find((m) => pos > m.start && pos < m.end)
          const left = inside(a),
            right = inside(b)
          if (left || right) field.setSelectionRange(left?.start ?? a, right?.end ?? b, field.selectionDirection)
          commands.update(field)
        }}
        onCompositionStart={commands.dismiss}
        onCompositionEnd={(e) => commands.update(e.currentTarget)}
        rows={2}
        maxLength={p.terminalDraft ? 64000 : undefined}
        aria-label={p.terminalDraft ? t('agent.placeholder', { agent: p.agentName }) : undefined}
        value={text}
        readOnly={sending}
        placeholder={suggestion?.text ?? placeholder(model)}
        onCopy={copySelection}
        onCut={copySelection}
        onPaste={input.paste}
        onChange={(e) => {
          markdown.change(e, !!p.compact)
          commands.update(e.currentTarget)
        }}
        onKeyDown={(e) => {
          // Enter during composition (Hangul and so on) commits the character (keyCode 229 is Safari's composing Enter).
          if (e.nativeEvent.isComposing || e.keyCode === 229) return
          if (undoTransfer(e, p.terminalDraft)) return
          if (removeReference(e)) return
          if (suggestion && e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
            e.preventDefault()
            accept()
            return
          }
          if (commands.key(e) || markdown.key(e)) return
          if (e.key === 'Escape') return escape(e)
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') return recall(e)
          controls.enter(e)
        }}
        style={{
          width: '100%',
          boxSizing: 'border-box',
          resize: 'none',
          // In browsers that do not know this property, the height stays at two lines as set by rows.
          fieldSizing: text || p.compact ? 'content' : 'fixed',
          overflowY: text || p.compact ? 'auto' : 'hidden',
          minHeight: p.compact ? 42 : 48,
          maxHeight: p.compact ? '40vh' : undefined,
          flex: 'none',
          display: 'block',
          padding: p.compact ? 0 : '4px 8px',
          margin: 0,
          border: 'none',
          outline: 'none',
          background: 'transparent',
          color: 'var(--chat-strong, var(--text))',
          ...chatFontOf(settings, !!p.compact),
        }}
      />
      {!!prompt.marks.length && <ImageMarks box={box} numbers={numbers} prompt={prompt} />}
    </div>
  )
}

function composerPreview(model: ComposerModel) {
  const {
    p,
    t,
    reply,
    setReply,
    text,
    setText,
    files,
    setFiles,
    numbers,
    maxBytes,
    view,
    setView,
    sending,
    setNote,
    box,
    commands,
    suggestion,
    accept,
    input,
  } = model
  return (
    <>
      <ComposerDetails details={p.details} />
      {commands.menu}
      {reply && (
        <ReplyPreview
          reply={reply}
          agentName={p.agentName}
          onReveal={(id) => p.onReveal?.(id)}
          onCancel={() => {
            setReply(undefined)
            box.current?.focus()
          }}
        />
      )}
      {view && (
        <ImageViewer
          gallery={view}
          offset={lastNumber(text)}
          onClose={() => setView(undefined)}
          onSave={(blob, notes, name) => {
            if (sending || p.busy) return t('notes.busy')
            const copy = new File([blob], nextImageName(name, files), { type: 'image/png' })
            const result = addFiles(files, [copy], t, maxBytes)
            if (result.error) return result.error
            setFiles(result.files)
            setText((now) => (now.trim() ? now + '\n\n' + notes : notes))
            setNote(undefined)
            p.onDraftInput?.()
            requestAnimationFrame(() => box.current?.focus())
            return undefined
          }}
        />
      )}
      <Attachments
        onView={setView}
        mobile={!!p.compact}
        files={files}
        numbers={p.terminalDraft ? undefined : numbers}
        busy={sending}
        onRemove={input.remove}
      />
      {input.notice}
      <DraftPreview text={text} />
      {suggestion && (
        <div className="prompt-suggestion" data-prompt-suggestion>
          <span aria-hidden="true">{suggestion.text}</span>
          <button
            type="button"
            tabIndex={-1}
            aria-label={t('agent.acceptSuggestion', { text: suggestion.text })}
            onMouseDown={(e) => e.preventDefault()}
            onClick={accept}
          >
            Tab
          </button>
        </div>
      )}
    </>
  )
}

function composerControls(model: ComposerModel) {
  const { p, t, sending, note, setNote, picker, attach, voice, listening, hasDraft, ready, controls } = model
  return (
    <>
      {listening && (
        <div role="status" style={{ display: 'flex', gap: 8, fontSize: 13, lineHeight: 1.5, color: 'var(--muted)' }}>
          <span className={voice.state === 'recording' ? 'mic-live' : undefined} style={{ flex: 'none' }}>
            {t(
              `voice.${voice.state === 'recording' ? 'listening' : voice.state === 'starting' ? 'starting' : 'finishing'}`,
            )}
          </span>
          <span style={{ color: 'var(--text3)', maxHeight: 60, overflowY: 'auto' }}>{voice.heard}</span>
        </div>
      )}
      {(sending || note) && (
        <div
          role={note ? 'alert' : 'status'}
          style={{
            overflowWrap: 'anywhere',
            fontSize: 12.5,
            lineHeight: 1.45,
            color: note ? 'var(--redtext)' : 'var(--muted)',
          }}
        >
          {note ?? t('attach.sending')}
        </div>
      )}
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        data-attach-input
        onChange={(e) => {
          attach(Array.from(e.target.files ?? []))
          // Lets a file be picked again after it was removed.
          e.target.value = ''
        }}
      />
      <ComposerActions
        tools={!p.compact && <DraftTools model={model} />}
        p={p}
        hasDraft={hasDraft}
        ready={ready}
        sending={sending}
        attach={() => picker.current?.click()}
        controls={controls}
        voice={voice}
        setNote={setNote}
      />
    </>
  )
}

export { appendQuote } from './use-composer.js'
