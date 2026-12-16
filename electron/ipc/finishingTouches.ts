/**
 * The note shown after a document was saved but a cosmetic step (blue lines, tool dropdowns,
 * contents links) failed.
 *
 * The step's own error message is written for a failed save ("sign-in expired, so this cannot be
 * saved", "please try again"). Repeating it here said something false, because the document WAS
 * saved, and "try again" would have made a duplicate. So only the technical details are kept, for
 * whoever supports the app, and the sentence is written for this situation.
 *
 * Kept free of Electron imports so it can be unit tested.
 */
export interface FinishingFailure {
  /** What is missing, finishing the sentence "could not be added:". */
  missing: string
  error: unknown
  /**
   * Set when a whole file was not made, not just a finishing touch: the tool to run on its own to
   * make it ("Quiz extraction"). Such a gap does need another run, so it gets its own sentence.
   */
  rerunWith?: string
}

const DETAILS = 'Details for support:'

function detailsOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const at = message.indexOf(DETAILS)
  return at === -1 ? '' : message.slice(at + DETAILS.length).trim()
}

export function finishingTouchNote(failures: FinishingFailure[], saved: 'document' | 'files' = 'document'): string {
  if (failures.length === 0) return ''
  const notMade = failures.filter((f) => f.rerunWith)
  const touches = failures.filter((f) => !f.rerunWith)
  const details = failures.map((f) => detailsOf(f.error)).filter(Boolean).join(' | ')
  const tools = [...new Set(notMade.map((f) => f.rerunWith as string))].join(' and ')
  return (
    (notMade.length
      ? ` Not made: ${notMade.map((f) => f.missing).join('; ')}. What to do: run ${tools} on its own for this course.`
      : '') +
    (touches.length
      ? ` ${saved === 'files' ? 'Your files are' : 'Your document is'} saved and open. Some finishing touches could not be added: ` +
        `${touches.map((f) => f.missing).join('; ')}. You do not need to run the extraction again for these.`
      : '') +
    (details ? ` ${DETAILS} ${details}` : '')
  )
}
