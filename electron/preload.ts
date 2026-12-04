import { contextBridge, ipcRenderer } from 'electron'

// Expose a narrow, typed API to the renderer — no direct Node/Electron access
contextBridge.exposeInMainWorld('api', {
  app: {
    /**
     * 'darwin' | 'win32' | 'linux'. A plain value rather than a call, because the layout
     * decides on it during the first render — the title bar has to leave room for macOS's
     * traffic lights immediately, not after a round trip that would show a visible jump.
     */
    platform: process.platform,
    version: (): Promise<string> => ipcRenderer.invoke('app:version'),
    /** Resolves to null when up to date, offline, or the check fails. */
    checkUpdate: (): Promise<{ version: string } | null> => ipcRenderer.invoke('app:checkUpdate'),
    /** User-initiated check. Always hits the network, and distinguishes a failed check. */
    checkUpdateNow: (): Promise<
      | { state: 'update-available'; current: string; latest: string }
      | { state: 'up-to-date'; current: string }
      | { state: 'check-failed'; current: string }
    > => ipcRenderer.invoke('app:checkUpdateNow'),
    openReleases: (): Promise<void> => ipcRenderer.invoke('app:openReleases'),
    /** "Don't show this again" on the notice shown before a local .html save. */
    getHideLocalSaveNotice: (): Promise<boolean> =>
      ipcRenderer.invoke('app:getHideLocalSaveNotice'),
    setHideLocalSaveNotice: (hide: boolean): Promise<void> =>
      ipcRenderer.invoke('app:setHideLocalSaveNotice', hide),
    /** Current interface zoom, plus the range the controls should stop at. */
    getZoom: (): Promise<{ level: number; min: number; max: number }> =>
      ipcRenderer.invoke('app:getZoom'),
    /** One step larger (delta > 0) or smaller. Resolves to the new level. */
    stepZoom: (delta: number): Promise<number> => ipcRenderer.invoke('app:stepZoom', delta),
    resetZoom: (): Promise<number> => ipcRenderer.invoke('app:resetZoom'),
    /** Opens a folder an extraction created. Resolves false for any other path. */
    showExportedFolder: (folderPath: string): Promise<boolean> =>
      ipcRenderer.invoke('app:showExportedFolder', folderPath),
    /** Shows a file this session saved in the computer's file manager. Resolves false for any other path. */
    showSavedFile: (filePath: string): Promise<boolean> => ipcRenderer.invoke('app:showSavedFile', filePath),
    /** Fires when zoom changes by any route, including the keyboard shortcuts. */
    onZoomChanged: (callback: (level: number) => void): (() => void) => {
      const listener = (_e: unknown, level: number) => callback(level)
      ipcRenderer.on('app:zoomChanged', listener)
      return () => ipcRenderer.removeListener('app:zoomChanged', listener)
    },
  },
  credentials: {
    save: (creds: Record<string, string>) => ipcRenderer.invoke('credentials:save', creds),
    load: (): Promise<Record<string, string>> => ipcRenderer.invoke('credentials:load'),
    clear: () => ipcRenderer.invoke('credentials:clear'),
  },
  dialog: {
    saveFile: (opts: { defaultName: string; ext: string; label: string }): Promise<string | null> =>
      ipcRenderer.invoke('dialog:saveFile', opts),
    chooseFolder: (opts: { title: string }): Promise<string | null> =>
      ipcRenderer.invoke('dialog:chooseFolder', opts),
  },
  canvas: {
    /** 'unknown' means the check itself failed (offline, Canvas down) — not a verdict. */
    verifyToken: (args: {
      token: string
      courseUrl?: string
    }): Promise<'valid' | 'expired' | 'unknown'> => ipcRenderer.invoke('canvas:verifyToken', args),
    exportContent: (args: unknown) => ipcRenderer.invoke('canvas:exportContent', args),
    exportClean: (args: unknown) => ipcRenderer.invoke('canvas:exportClean', args),
    exportQuizzes: (args: unknown) => ipcRenderer.invoke('canvas:exportQuizzes', args),
    exportRubrics: (args: unknown) => ipcRenderer.invoke('canvas:exportRubrics', args),
    exportSettings: (args: unknown) => ipcRenderer.invoke('canvas:exportSettings', args),
    exportMarkdown: (args: unknown) => ipcRenderer.invoke('canvas:exportMarkdown', args),
    exportImscc: (args: unknown) => ipcRenderer.invoke('canvas:exportImscc', args),
    comprehensivePlan: (args: unknown) => ipcRenderer.invoke('canvas:comprehensivePlan', args),
    comprehensiveBuild: (args: unknown) => ipcRenderer.invoke('canvas:comprehensiveBuild', args),
    exportToDrive: (args: unknown) => ipcRenderer.invoke('canvas:exportToDrive', args),
    getCourseName: (args: unknown) => ipcRenderer.invoke('canvas:getCourseName', args),
    listModules: (args: unknown) => ipcRenderer.invoke('canvas:listModules', args),
    listCourses: (args: unknown) => ipcRenderer.invoke('canvas:listCourses', args),
    listItems: (args: unknown) => ipcRenderer.invoke('canvas:listItems', args),
    cancelExport: (jobId: string): Promise<boolean> =>
      ipcRenderer.invoke('canvas:cancelExport', jobId),
    /** Subscribe to extraction progress. Returns an unsubscribe function. */
    onExportProgress: (
      callback: (data: { jobId: string; done: number; total: number }) => void,
    ): (() => void) => {
      const listener = (_e: unknown, data: { jobId: string; done: number; total: number }) =>
        callback(data)
      ipcRenderer.on('canvas:exportProgress', listener)
      return () => ipcRenderer.removeListener('canvas:exportProgress', listener)
    },
  },
  google: {
    /** Stops waiting for the browser. True if a sign-in was waiting. */
    cancelSignIn: (): Promise<boolean> => ipcRenderer.invoke('google:cancelSignIn'),
    signIn: (options?: {
      useAnotherAccount?: boolean
    }): Promise<{ signedIn: boolean; email?: string; name?: string; picture?: string }> =>
      ipcRenderer.invoke('google:signIn', options),
    signOut: () => ipcRenderer.invoke('google:signOut'),
    status: (): Promise<{ signedIn: boolean; email?: string; name?: string; picture?: string }> =>
      ipcRenderer.invoke('google:status'),
    /** Whether the stored sign-in still works: 'valid', 'expired', 'unknown' (could not ask) or 'none'. */
    verify: (): Promise<'valid' | 'expired' | 'unknown' | 'none'> => ipcRenderer.invoke('google:verify'),
    /** Fires when a stored sign-in turns out to be dead. Returns an unsubscribe function. */
    onSignedOut: (callback: () => void): (() => void) => {
      const listener = () => callback()
      ipcRenderer.on('google:signedOut', listener)
      return () => ipcRenderer.removeListener('google:signedOut', listener)
    },
  },
})
