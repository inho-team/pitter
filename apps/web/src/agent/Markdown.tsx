import { Link } from './Link.js'
import { ChatFile, ChatFileScope } from './ChatFiles.js'
import { Children, createContext, isValidElement, useContext, useId, useMemo, memo, type ReactNode } from 'react'
import type { Components, Options } from 'react-markdown'
import remarkCjkFriendly from 'remark-cjk-friendly'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock.js'
import { growingMarkdown } from './growing-markdown.js'
import { hasHangul } from './hangul.js'
import { remarkBreaks } from './remark-breaks.js'
import { remarkUrlTail } from './remark-url-tail.js'
import { ScrollTable } from './ScrollTable.js'

// A single tilde is common in ranges (3~5 min), so it is not treated as strikethrough.
const plugins: Options['remarkPlugins'] = [
  [remarkGfm, { singleTilde: false }],
  remarkCjkFriendly,
  remarkUrlTail,
  remarkBreaks,
]

/** Only http and https addresses can be clicked. The rest become empty values and show as text. */
const webUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : '')

/** Whether a paragraph holds only bold text. Agents often write subheadings this way. */
const boldOnly = (node: { children: { type: string; value?: string; tagName?: string }[] } | undefined) => {
  const rest = node?.children.filter((c) => c.type !== 'text' || c.value?.trim()) ?? []
  return rest.length === 1 && rest[0]!.tagName === 'strong'
}

interface Inline {
  type: string
  value?: string
  children?: Inline[]
}
const inlineText = (node: Inline): string => node.value ?? node.children?.map(inlineText).join('') ?? ''

const Source = createContext<string | undefined>(undefined)

function Fence({ children, line }: { children?: ReactNode; line: number | undefined }) {
  const source = useContext(Source)
  const id = source && line ? JSON.stringify([source, line]) : undefined
  return (
    <CodeBlock key={id} blockId={id}>
      {children}
    </CodeBlock>
  )
}

const TaskLabel = createContext<string | undefined>(undefined)

function TaskItem({ children, className }: { children?: ReactNode; className: string }) {
  const id = useId()
  const parts = Children.toArray(children)
  const nested = parts.findIndex((part) => isValidElement(part) && (part.type === 'ul' || part.type === 'ol'))
  return (
    <li className={className} id={nested < 0 ? id : undefined}>
      <TaskLabel.Provider value={id}>
        {nested < 0 ? children : <div id={id}>{parts.slice(0, nested)}</div>}
      </TaskLabel.Provider>
      {nested >= 0 && parts.slice(nested)}
    </li>
  )
}

const components: Components = {
  li: ({ node: _node, className, children, ...props }) =>
    className?.includes('task-list-item') ? (
      <TaskItem className={className}>{children}</TaskItem>
    ) : (
      <li className={className} {...props}>
        {children}
      </li>
    ),
  input: function TaskCheckbox({ node: _node, ...props }) {
    return <input {...props} aria-labelledby={useContext(TaskLabel)} />
  },
  span: ({ node, children }) => {
    const props = node?.properties
    const path = props?.dataChatPath
    if (typeof path !== 'string') return <span>{children}</span>
    const line = Number(props?.dataChatLine)
    const column = Number(props?.dataChatColumn)
    return (
      <ChatFile
        target={{ path, ...(line ? { line } : {}), ...(column ? { column } : {}) }}
        detected={props?.dataDetected === true}
      >
        {children}
      </ChatFile>
    )
  },
  p: ({ node, children }) => <p data-bold-line={boldOnly(node) || undefined}>{children}</p>,
  em: ({ node, children }) => <em data-hangul={(node && hasHangul(inlineText(node))) || undefined}>{children}</em>,
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  // Images are shown as links instead of loaded, so that merely viewing an answer sends no request outside.
  img: ({ src, alt }) => <Link href={typeof src === 'string' ? src : undefined}>{alt || src}</Link>,
  table: ({ children }) => <ScrollTable>{children}</ScrollTable>,
  pre: ({ node, children }) => <Fence line={node?.position?.start.line}>{children}</Fence>,
}

/** Renders an agent's answer with formatting. HTML in the answer is shown as text, never executed. */
export const Markdown = memo(function Markdown({
  text,
  source,
  rehypePlugins,
}: {
  text: string
  source?: string
  /** A plugin that changes the rendered result (highlighting quoted spots in knowledge). Do not create a new one on every call. */
  rehypePlugins?: Options['rehypePlugins']
}) {
  const files = useContext(ChatFileScope)?.plugin
  const parse = useMemo(
    () =>
      growingMarkdown({
        remarkPlugins: files ? [...plugins, files] : plugins,
        rehypePlugins,
        components,
        urlTransform: webUrl,
      }),
    [files, rehypePlugins],
  )
  return (
    <div className="md">
      <Source.Provider value={source}>{parse(text)}</Source.Provider>
    </div>
  )
})
