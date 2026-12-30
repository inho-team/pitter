// Pitter focused editing. Earlier Orca port (MIT) documented in packages/core-runtime/PORTS.md.
import { spaceDictation } from '@pitter/protocol'
type Frame = { readonly frames: Frame[]; executeJavaScript(code: string): Promise<unknown> }

// Run the focus and selection checks again immediately before editing.
// A focused subframe receives the transcript only after it confirms an editable selection.
const context = `(() => {
 if(!document.hasFocus())return null
 let field=document.activeElement
 while(field?.shadowRoot?.activeElement)field=field.shadowRoot.activeElement
 if(!field)return null
 if(field.matches("iframe,frame"))return 'child'
 if(field.matches(':disabled,[readonly],[aria-readonly=true],[aria-disabled=true],[autocomplete~=one-time-code i],[autocomplete~=current-password i],[autocomplete~=new-password i]'))return null
 if(field instanceof HTMLInputElement||field instanceof HTMLTextAreaElement){
   if(field instanceof HTMLInputElement&&!['text','search','url','tel','email'].includes(field.type))return null
   const start=field.selectionStart??field.value.length
   const end=field.selectionEnd??start
   return [field.value.slice(Math.max(0,start-200),start),field.value.slice(end,end+200)]
 }
 if(!field.isContentEditable)return null
 const selection=field.getRootNode().getSelection?.()??window.getSelection()
 if(!selection?.rangeCount)return null
 const range=selection.getRangeAt(0)
 if(!field.contains(range.commonAncestorContainer))return null
 const left=range.cloneRange(),right=range.cloneRange()
 left.selectNodeContents(field)
 right.selectNodeContents(field)
 left.setEnd(range.startContainer,range.startOffset)
 right.setStart(range.endContainer,range.endOffset)
 const container=range.startContainer.parentElement
 const line=range.startOffset===0&&container&&container!==field&&getComputedStyle(container).display==='block'
 return [line?'':left.toString().slice(-200),right.toString().slice(0,200)]
})()`

export async function insertDictation(frame: Frame, said: string): Promise<boolean> {
  if (!said) return false
  const around = await frame.executeJavaScript(context).catch(() => null)
  if (around === 'child') {
    for (const child of frame.frames) if (await insertDictation(child, said)) return true
    return false
  }
  if (
    !Array.isArray(around) ||
    around.length !== 2 ||
    !around.every((value) => typeof value === 'string' && value.length <= 200)
  )
    return false
  const text = spaceDictation(around[0], said, around[1])
  const command = `(() => {
 const expected=${JSON.stringify(around)}
 const now=${context}
 if(!Array.isArray(now)||expected[0]!==now[0]||expected[1]!==now[1])return false
 if(document.execCommand('insertText',false,${JSON.stringify(text)}))return true
 const next=${context}
 return Array.isArray(next)&&(now[0]!==next[0]||now[1]!==next[1])
 })()`
  return (await frame.executeJavaScript(command).catch(() => false)) === true
}
