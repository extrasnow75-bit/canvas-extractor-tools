/**
 * Allowlist of destinations the save dialog has actually handed out.
 *
 * The renderer picks a file through the native save dialog and then passes the resulting
 * path back to the main process on the extraction call. Nothing in that round trip proves the
 * path is the one the dialog returned — the extraction handlers receive an ordinary string from
 * the renderer, and a string is a string. Without this check, anything able to run script in
 * the renderer could write to any path the user can write, with content that is partly
 * author-controlled (Canvas item bodies pass through into the HTML verbatim).
 *
 * So the dialog records what it issues and an extraction redeems it. Single use: the renderer
 * opens the dialog immediately before each extraction, so there is no legitimate flow that
 * writes the same path twice without asking again.
 */
const issued = new Set<string>()

export function rememberSavePath(path: string): void {
  issued.add(path)
}

/** Throws unless `path` came from the save dialog and has not already been written. */
export function consumeSavePath(path: string): string {
  if (!issued.delete(path)) {
    throw new Error('The app can only save where you chose in the save window, so nothing was saved. What to do: extract again and choose where to save.')
  }
  return path
}

/**
 * The same single-use rule for a folder, for extractions that write several files.
 *
 * The folder picker records what it hands out and the extraction redeems it. The extraction
 * then makes a new folder of its own inside it and writes only there, so a compromised renderer
 * cannot point an extraction at an arbitrary existing directory.
 */
const issuedFolders = new Set<string>()

export function rememberSaveFolder(path: string): void {
  issuedFolders.add(path)
}

/** Throws unless `path` came from the folder picker and has not already been used. */
export function consumeSaveFolder(path: string): string {
  if (!issuedFolders.delete(path)) {
    throw new Error('The app can only save in a folder you chose, so nothing was saved. What to do: extract again and choose a folder.')
  }
  return path
}

/** Folders an extraction created, so "Open folder" can open only those. */
const exportedFolders = new Set<string>()

export function rememberExportedFolder(path: string): void {
  exportedFolders.add(path)
}

export function isExportedFolder(path: string): boolean {
  return exportedFolders.has(path)
}
