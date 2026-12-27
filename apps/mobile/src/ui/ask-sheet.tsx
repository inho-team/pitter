import { Children, isValidElement, type ReactNode } from 'react'
import { ScrollView, View, type ScrollViewProps } from 'react-native'
import { Sheet } from './sheet'

/**
 * Waits until any open dialog or system picker has fully gone down. If the dialog changes before that, iOS fails to show the new one,
 * and this screen's dialogs do not appear after that either.
 */
export const windowClosed = () => new Promise<void>((done) => setTimeout(done, 600))

/** A sheet for answering what the page asked. It rises from the bottom and moves above the keyboard when it appears. */
export function AskSheet({
  title,
  onClose,
  children,
  actions,
}: {
  title: string
  /** Android's back button. */
  onClose(): void
  children: ReactNode
  /** The buttons placed at the end. */
  actions: ReactNode
}) {
  // Existing prompts wrap long sections in ScrollViews. Keep their spacing and use a single gesture owner.
  return (
    <Sheet visible title={title} onClose={onClose} actions={actions} detents={['content-fit', 'large']}>
      {Children.map(children, (child) =>
        isValidElement<ScrollViewProps>(child) && child.type === ScrollView ? (
          <View style={child.props.contentContainerStyle}>{child.props.children}</View>
        ) : (
          child
        ),
      )}
    </Sheet>
  )
}
