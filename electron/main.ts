import { MSG_BAD_COURSE_URL, MSG_BAD_SITE } from './ipc/canvasMessages'
import { canStoreSecurely } from './ipc/secureStorage'
import { app, BrowserWindow, ipcMain, dialog, safeStorage, shell, type IpcMainInvokeEvent } from 'electron'
import { finishingTouchNote, type FinishingFailure } from './ipc/finishingTouches'
import { listMyCourses, normalizeSite } from './ipc/courseList'
import { extractionStampText } from './ipc/cleanFormat'
import { BLUEPRINT_LINE_SPACING } from './ipc/blueprintFormat'
import { isAllowedExternalUrl } from './ipc/externalUrls'
import { join } from 'path'
import { readFileSync, writeFileSync, existsSync } from 'fs'
import { handleCanvasExport, buildContentHtml, makeProgressReporter } from './ipc/canvasExport'
import { handleQuizExport, buildQuizzesHtml } from './ipc/quizExport'
import { handleRubricExport, buildRubricsHtml } from './ipc/rubricExport'
import { handleSettingsExport, buildSettingsData, withBlankTemplates, templateTabColor, ACCESS_CODE_WARNING } from './ipc/settingsExport'
import { createSettingsSpreadsheet } from './ipc/googleSheets'
import {
  parseCourseUrl,
  canvasGetOne,
  canvasGet,
  CourseRef,
  beginJob,
  endJob,
  cancelJob,
  isCancellation,
  verifyToken,
  courseCodeLabel,
  DEFAULT_CANVAS_ORIGIN,
} from './ipc/canvasUtils'
import { signIn, cancelSignIn, getStatus, signOut, verifySignIn } from './ipc/googleAuth'
import { MSG_NOT_SIGNED_IN, MSG_SIGN_IN_EXPIRED } from './ipc/googleMessages'
import { uploadHtmlAsDoc, openInBrowser } from './ipc/googleDrive'
import { applyDueHeaderBorders, linkContentsToHeadings, applyToolChips, applyPageBreaks, assignHeadingIds, applyPageLayout } from './ipc/googleDocs'
import { buildCleanHtml, handleCleanExport, DEFAULT_CLEAN_OPTIONS } from './ipc/cleanExport'
import { listItemsForTool, PickerTool } from './ipc/listItems'
import { checkForUpdate, checkNow, RELEASES_PAGE } from './ipc/updateCheck'
import { rememberSavePath, rememberSaveFolder, isExportedFolder } from './ipc/savePaths'
import { handleMarkdownExport } from './ipc/markdownExport'
import { handleImsccExport } from './ipc/imsccExport'
import { handleComprehensivePlan, handleComprehensiveBuild } from './ipc/comprehensiveExport'
import { readSettings, updateSettings } from './ipc/settings'
import {
  applyZoomLevel,
  getSavedZoomLevel,
  registerZoomShortcuts,
  stepZoom,
  MIN_ZOOM_LEVEL,
  MAX_ZOOM_LEVEL,
} from './ipc/zoom'

const CREDS_PATH = join(app.getPath('userData'), 'credentials.enc')

/**
 * True only for a navigation back to the page this window already shows.
 *
 * Deliberately not an origin comparison. Every `file://` URL has the origin `"null"`, so in
 * the packaged build — which loads the UI with `loadFile` — comparing origins matches *any*
 * local file and waves it through. That would let a navigation to, say, a downloaded HTML
 * file run inside this window, where the preload bridge is attached and hands it the whole
 * `window.api` surface. Under `file://` we therefore require the exact same document, and
 * only the dev server (a real http origin, which reloads itself for HMR) gets origin
 * treatment.
 */
function isOwnPage(win: BrowserWindow, url: string): boolean {
  const current = win.webContents.getURL()
  if (!current) return false
  try {
    const target = new URL(url)
    const here = new URL(current)
    if (here.origin === 'null' || target.origin === 'null') {
      return target.protocol === here.protocol && target.pathname === here.pathname
    }
    return target.origin === here.origin
  } catch {
    return false
  }
}

/**
 * Every handler below answers only the app's own page, in the window's top frame. Nothing else
 * should ever be able to send these messages (the window never loads other pages, and frames are
 * refused), but if something did, it gets no token and no file access.
 */
function fromOwnPage(e: Electron.IpcMainInvokeEvent): boolean {
  const frame = e.senderFrame
  const win = BrowserWindow.fromWebContents(e.sender)
  if (!frame || !win || frame.parent) return false
  return isOwnPage(win, frame.url)
}

function handle(
  channel: string,
  listener: (e: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown,
): void {
  ipcMain.handle(channel, (e, ...args) => {
    if (!fromOwnPage(e)) throw new Error('The app refused a request that did not come from its own window. What to do: close the app, open it again, and try again.')
    return listener(e, ...args)
  })
}

/**
 * Hand a URL to the OS browser — but only if it is one the OS should treat as a web page.
 *
 * `shell.openExternal` launches whatever the platform has registered for the scheme, so an
 * unfiltered call is a general "run something" primitive: `file://` opens a local (or UNC)
 * executable, and Windows protocol handlers have a long history of turning this into remote
 * code execution. Everything this app legitimately opens — the Google consent screen, the
 * finished Doc, the releases page, Canvas help — is http(s).
 */
async function openExternalSafely(url: string): Promise<void> {
  let scheme: string
  try {
    scheme = new URL(url).protocol
  } catch {
    return
  }
  if (scheme !== 'http:' && scheme !== 'https:') return
  // Only the places the app itself sends people to (see externalUrls.ts).
  if (!isAllowedExternalUrl(url, approvedHosts)) return
  await shell.openExternal(url)
}

const IS_MAC = process.platform === 'darwin'

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 900,
    height: 700,
    minWidth: 700,
    minHeight: 550,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
    /**
     * The app draws its own 36px blue title bar (see the <header> in App.tsx), so the native
     * one is hidden on both platforms — but the two need different arrangements.
     *
     * macOS keeps its traffic-light buttons whatever the style, and under plain 'hidden' they
     * sit in the top-left corner directly on top of the app's own title. 'hiddenInset' plus an
     * explicit position places them deliberately, centred in that 36px strip, and App.tsx
     * leaves room for them. titleBarOverlay is a Windows/Linux feature — it styles the caption
     * buttons, which macOS does not have — so it is not passed there at all.
     */
    titleBarStyle: IS_MAC ? 'hiddenInset' : 'hidden',
    ...(IS_MAC
      ? { trafficLightPosition: { x: 13, y: 11 } }
      : {
          titleBarOverlay: {
            color: '#0033a0',
            symbolColor: '#ffffff',
            height: 36,
          },
        }),
    backgroundColor: '#f8fafc',
  })

  // This window only ever shows our own bundled UI. Everything external — the Google consent
  // screen, the finished Doc, the Canvas help article — is opened in the user's real browser
  // via shell.openExternal. So refuse both routes by which remote content could end up
  // rendering inside the app instead: window.open, and navigation away from our own page.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void openExternalSafely(url)
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (event, url) => {
    if (isOwnPage(win, url)) return
    event.preventDefault()
    void openExternalSafely(url)
  })

  registerZoomShortcuts(win)

  // Restore the saved zoom once the page exists. Setting it earlier has no effect: Electron
  // resets the zoom level for each new document.
  win.webContents.on('did-finish-load', () => {
    applyZoomLevel(win, getSavedZoomLevel())
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

/** The window a renderer message came from, so zoom applies to the right one. */
function windowFor(e: { sender: Electron.WebContents }): BrowserWindow | null {
  return BrowserWindow.fromWebContents(e.sender)
}

// ─── Credential storage (safeStorage = Windows Credential Manager) ────────────

handle('credentials:save', (_e, creds: Record<string, string>) => {
  if (!canStoreSecurely()) {
    throw new Error('OS keychain not available')
  }
  const encrypted = safeStorage.encryptString(JSON.stringify(creds))
  writeFileSync(CREDS_PATH, encrypted)
})

handle('credentials:load', () => {
  if (!existsSync(CREDS_PATH)) return {}
  if (!canStoreSecurely()) return {}
  try {
    const encrypted = readFileSync(CREDS_PATH)
    return JSON.parse(safeStorage.decryptString(encrypted))
  } catch {
    return {}
  }
})

handle('credentials:clear', () => {
  if (existsSync(CREDS_PATH)) {
    writeFileSync(CREDS_PATH, Buffer.alloc(0))
  }
})

// ─── File save dialog ─────────────────────────────────────────────────────────

handle('dialog:saveFile', async (_e, opts: { defaultName: string; ext: string; label: string }) => {
  const { filePath } = await dialog.showSaveDialog({
    // A bare file name opens the dialog wherever it was last used, which on a fresh install is
    // Documents. Files that are downloads belong in Downloads, on Windows and macOS alike.
    defaultPath: join(app.getPath('downloads'), opts.defaultName),
    filters: [{ name: opts.label, extensions: [opts.ext] }],
  })
  if (!filePath) return null
  // The extraction handlers will only write to a path this dialog issued; see savePaths.ts.
  rememberSavePath(filePath)
  savedFiles.add(filePath)
  return filePath
})

// ─── Update check ─────────────────────────────────────────────────────────────

// A folder for an extraction that writes several files. Redeemed once; see savePaths.ts.
handle('dialog:chooseFolder', async (_e, opts: { title: string }) => {
  const { filePaths, canceled } = await dialog.showOpenDialog({
    title: opts.title,
    defaultPath: app.getPath('downloads'),
    properties: ['openDirectory', 'createDirectory'],
  })
  if (canceled || filePaths.length === 0) return null
  rememberSaveFolder(filePaths[0])
  return filePaths[0]
})

/** Files the save window handed out this session: the only ones "Show in folder" will reveal. */
const savedFiles = new Set<string>()

handle('app:showSavedFile', (_e, filePath: string) => {
  if (typeof filePath !== 'string' || !savedFiles.has(filePath) || !existsSync(filePath)) return false
  shell.showItemInFolder(filePath)
  return true
})

// Opens only a folder an extraction created, never an arbitrary path from the renderer.
handle('app:showExportedFolder', async (_e, folderPath: string) => {
  if (!isExportedFolder(folderPath)) return false
  return (await shell.openPath(folderPath)) === ''
})

handle('app:version', () => app.getVersion())
handle('app:checkUpdate', () => checkForUpdate())

// The user-initiated check. Unlike app:checkUpdate it hits the network every time and
// reports whether the check itself failed, rather than folding that into "no update".
handle('app:checkUpdateNow', () => checkNow())

// Takes no URL on purpose: the destination is a constant here, so the renderer cannot use
// this as a general "open any link in the browser" capability.
handle('app:openReleases', () => shell.openExternal(RELEASES_PAGE))

// Whether the local-save notice has been dismissed for good. A display preference, so it
// lives in settings.json rather than the keychain.
handle('app:getHideLocalSaveNotice', () => readSettings().hideLocalSaveNotice === true)
handle('app:setHideLocalSaveNotice', (_e, hide: boolean) => {
  updateSettings({ hideLocalSaveNotice: hide === true })
})

// ─── Interface zoom ───────────────────────────────────────────────────────────

handle('app:getZoom', (e) => {
  const win = windowFor(e)
  return {
    level: win ? win.webContents.getZoomLevel() : 0,
    min: MIN_ZOOM_LEVEL,
    max: MAX_ZOOM_LEVEL,
  }
})

handle('app:stepZoom', (e, delta: number) => {
  const win = windowFor(e)
  // Only ever ±1 from the renderer; the size of a step is not the renderer's decision.
  return win ? stepZoom(win, delta > 0 ? 1 : -1) : 0
})

handle('app:resetZoom', (e) => {
  const win = windowFor(e)
  return win ? applyZoomLevel(win, 0) : 0
})

// ─── Canvas feature handlers ──────────────────────────────────────────────────

/**
 * Every call that sends the Canvas token somewhere asks first if the site is not one the person has
 * approved (see confirmCanvasHost). Guarding only the course check would leave the other calls as
 * a way around it, and a Cancel would not actually keep the token from the site.
 */
async function denyUnapprovedHost(
  e: IpcMainInvokeEvent,
  courseUrl: string | undefined,
): Promise<{ ok: false; message: string } | null> {
  const parsed = courseUrl ? parseCourseUrl(courseUrl) : null
  if (!parsed) return null // the handler reports a bad address in its own words
  const host = new URL(parsed.baseUrl).host
  if (await confirmCanvasHost(BrowserWindow.fromWebContents(e.sender), host)) return null
  return { ok: false, message: 'Cancelled, so your Canvas token was not sent to that site. What to do: if that is your school’s Canvas, try again and choose to send it.' }
}

function guarded<A extends { courseUrl?: string }, R>(
  handler: (e: IpcMainInvokeEvent, args: A) => R | Promise<R>,
): (e: IpcMainInvokeEvent, args: A) => Promise<R | { ok: false; message: string }> {
  return async (e, args) => (await denyUnapprovedHost(e, args?.courseUrl)) ?? handler(e, args)
}

handle(
  'canvas:verifyToken',
  guarded((_e, args: { token: string; courseUrl?: string }) => {
    const parsed = args.courseUrl ? parseCourseUrl(args.courseUrl) : null
    return verifyToken(args.token, parsed?.baseUrl)
  }),
)

handle('canvas:exportContent', guarded(handleCanvasExport))
handle('canvas:exportClean', guarded(handleCleanExport))
handle('canvas:exportQuizzes', guarded(handleQuizExport))
handle('canvas:exportRubrics', guarded(handleRubricExport))
handle('canvas:exportSettings', guarded(handleSettingsExport))
handle('canvas:exportMarkdown', guarded(handleMarkdownExport))
handle('canvas:exportImscc', guarded(handleImsccExport))
handle('canvas:comprehensivePlan', guarded(handleComprehensivePlan))
handle('canvas:comprehensiveBuild', guarded(handleComprehensiveBuild))

// Stop a running extraction. Cancellation is cooperative: the builders check between
// items, so the extraction ends at its next checkpoint rather than instantly.
handle('canvas:cancelExport', (_e, jobId: string) => cancelJob(jobId))

// ─── Course lookup (for the shared Canvas-course card) ────────────────────────

/**
 * Canvas sites the person has approved in the native dialog during this run. The Boise State site is
 * always trusted; any other address is asked about once, because the access token goes with every
 * request and a look-alike site (anyone can open an instructure.com trial) would receive it.
 */
const approvedHosts = new Set<string>([new URL(DEFAULT_CANVAS_ORIGIN).host])

async function confirmCanvasHost(win: BrowserWindow | null, host: string): Promise<boolean> {
  if (approvedHosts.has(host)) return true
  const { response } = win
    ? await dialog.showMessageBox(win, {
        type: 'warning',
        buttons: ['Cancel', `Use ${host}`],
        defaultId: 0,
        cancelId: 0,
        title: 'Send your Canvas token to this site?',
        message: `Send your Canvas token to ${host}?`,
        detail:
          `The app will send your Canvas access token to ${host}.\n\nThat token can read your ` +
          'courses, enrollments and student records, so only continue if this is your school\u2019s Canvas site.',
      })
    : { response: 0 }
  if (response !== 1) return false
  approvedHosts.add(host)
  return true
}

handle('canvas:getCourseName', async (e, args: { courseUrl: string; token: string }) => {
  const parsed = parseCourseUrl(args.courseUrl)
  if (!parsed) return { ok: false, message: MSG_BAD_COURSE_URL }
  const ref: CourseRef = { ...parsed, token: args.token }
  const denied = await denyUnapprovedHost(e, args.courseUrl)
  if (denied) return denied
  try {
    const course = await canvasGetOne<{ name: string; course_code?: string }>(
      `/courses/${ref.courseId}`,
      ref,
    )
    // `code` is what the saved file names are prefixed with. It comes back separately from
    // the display name because the renderer needs it before an extraction starts, and it is
    // absent whenever the course code does not carry a recognisable DEPT + number.
    return { ok: true, name: course.name, code: courseCodeLabel(course.course_code) ?? undefined }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Could not load course.' }
  }
})

// The modules, for choosing which ones the markdown export writes.
handle(
  'canvas:listModules',
  guarded(async (_e, args: { courseUrl: string; token: string }) => {
    const parsed = parseCourseUrl(args.courseUrl)
    if (!parsed) return { ok: false, message: MSG_BAD_COURSE_URL }
    const ref: CourseRef = { ...parsed, token: args.token }
    try {
      const modules = await canvasGet<{ id: number; name: string; items_count?: number }>(`/courses/${ref.courseId}/modules`, ref)
      return { ok: true, modules: modules.map((m) => ({ id: String(m.id), name: m.name, itemCount: m.items_count ?? 0 })) }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : 'Could not load the modules.' }
    }
  }),
)

// ─── The person's own courses (for the "Choose from my courses" list) ─────────

handle('canvas:listCourses', async (e, args: { site: string; token: string }) => {
  const site = normalizeSite(args.site)
  if (!site) return { ok: false, message: MSG_BAD_SITE }
  if (!(await confirmCanvasHost(BrowserWindow.fromWebContents(e.sender), new URL(site).host))) {
    return { ok: false, message: 'Cancelled, so your Canvas token was not sent to that site and no courses were loaded. What to do: if that is your school’s Canvas, try again and choose to send it.' }
  }
  try {
    return { ok: true, site, ...(await listMyCourses(site, args.token)) }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Could not load your courses.' }
  }
})

// ─── Picker item listing (for "choose specific items" on each extraction tool) ─

handle(
  'canvas:listItems',
  guarded(async (_e, args: { tool: PickerTool; courseUrl: string; token: string }) => {
    const parsed = parseCourseUrl(args.courseUrl)
    if (!parsed) return { ok: false, message: MSG_BAD_COURSE_URL }
    const ref: CourseRef = { ...parsed, token: args.token }
    try {
      const items = await listItemsForTool(args.tool, ref)
      return { ok: true, items }
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : 'Could not load items.' }
    }
  }),
)

// ─── Google sign-in ───────────────────────────────────────────────────────────

handle('google:signIn', (_e, options?: { useAnotherAccount?: boolean }) => signIn(options))
handle('google:cancelSignIn', () => cancelSignIn())
handle('google:status', () => getStatus())
// Whether the stored sign-in still works, which 'status' does not say. See verifySignIn.
handle('google:verify', () => verifySignIn())
handle('google:signOut', () => signOut())

// ─── Extract to Google Drive (build HTML → upload as Google Doc → open) ────────

handle(
  'canvas:exportToDrive',
  async (
    e,
    args: {
      tool: 'content' | 'clean' | 'quizzes' | 'rubrics' | 'settings'
      courseUrl: string
      token: string
      selectedIds?: string[]
      jobId?: string
      options?: { pageBreaks?: boolean; toolLabels?: boolean }
    },
  ) => {
    // The same check every other Canvas call makes: the token goes to no site the person has not
    // approved. This route was missing it, so a pasted look-alike address could receive the token.
    const denied = await denyUnapprovedHost(e, args.courseUrl)
    if (denied) return denied
    const parsed = parseCourseUrl(args.courseUrl)
    if (!parsed) return { ok: false, message: MSG_BAD_COURSE_URL }
    // Checked before any Canvas work. The upload is the last step, so without this a person who
    // is not signed in waits through the whole extraction and only then learns it cannot be saved.
    // Google being unreachable is not a reason to stop: that is tried anyway.
    const signedIn = await verifySignIn()
    if (signedIn === 'none') return { ok: false, message: MSG_NOT_SIGNED_IN }
    if (signedIn === 'expired') return { ok: false, message: MSG_SIGN_IN_EXPIRED }

    const selectedIds = args.selectedIds ? new Set(args.selectedIds) : null
    const cancel = beginJob(args.jobId)
    const ref: CourseRef = { ...parsed, token: args.token, cancel }
    const progress = makeProgressReporter(e, args.jobId)

    // The settings tool produces a Sheet rather than a Doc, so it takes its own path through
    // Canvas fetch → Sheets API rather than the shared "build HTML → upload as Doc" one below.
    if (args.tool === 'settings') {
      let webViewLink: string
      let accessCodeNote = ''
      try {
        // reservedSteps: 1 — writing the spreadsheet is the slowest step here, and without
        // reserving it the bar reached 100% before that work started and the app looked hung.
        const data = await buildSettingsData(ref, selectedIds, cancel, progress, 1)
        if (data.tabs.length === 0) {
          return { ok: false, message: 'No settings tables were chosen, so nothing was made. What to do: tick at least one item in the list, then extract again.' }
        }
        // The four blank template tabs go last, in their type colours; the course's own tabs keep no colour.
        const sheetData = withBlankTemplates(data)
        const created = await createSettingsSpreadsheet(
          sheetData,
          `${data.courseName} Settings Tables`,
          [],
          {
            courseName: data.courseName,
            courseUrl: `${ref.baseUrl}/courses/${ref.courseId}`,
            when: extractionStampText().replace(/^Extracted /, ''),
          },
          (index) => (sheetData.tabs[index].blankTemplate ? templateTabColor(sheetData.tabs[index].template.kind) : undefined),
        )
        webViewLink = created.webViewLink
        accessCodeNote = data.containsAccessCode ? ACCESS_CODE_WARNING : ''
        progress?.(data.tabs.length + 1, data.tabs.length + 1)
      } catch (err) {
        if (isCancellation(err)) {
          return { ok: false, message: 'Extraction cancelled — nothing was uploaded.', cancelled: true }
        }
        throw err
      } finally {
        endJob(args.jobId)
      }
      await openInBrowser(webViewLink)
      return {
        ok: true,
        message: 'Created in your Google Drive and opened in your browser.' + accessCodeNote,
        webViewLink,
      }
    }

    let html: string
    let cleanHeadings: Array<{ text: string; breakBefore: boolean }> = []
    let docName: string

    try {
      if (args.tool === 'content') {
        // cssBorders: false — the Docs importer turns the due-header border CSS into grey
        // rules of its own; applyDueHeaderBorders below is what draws the blue ones.
        const built = await buildContentHtml(ref, selectedIds, cancel, progress, false)
        html = built.html
        docName = `${built.courseName} — Course Content Extraction`
      } else if (args.tool === 'clean') {
        const built = await buildCleanHtml(ref, selectedIds, cancel, progress, {
          ...DEFAULT_CLEAN_OPTIONS,
          ...args.options,
        })
        html = built.html
        cleanHeadings = built.headings
        docName = `${built.courseName} — Clean Course Content Extraction`
      } else if (args.tool === 'quizzes') {
        const built = await buildQuizzesHtml(ref, selectedIds, cancel, progress)
        if (!built) return { ok: false, empty: true, message: 'This course has no quizzes, so there was nothing to extract and no file was made.' }
        html = built.html
        docName = `${built.courseName} Quiz Questions`
      } else {
        const built = await buildRubricsHtml(ref, selectedIds, cancel, progress)
        if (!built) return { ok: false, empty: true, message: 'This course has no rubrics, so there was nothing to extract and no file was made.' }
        html = built.html
        docName = `${built.courseName} Rubrics`
      }
    } catch (err) {
      if (isCancellation(err)) {
        return { ok: false, message: 'Extraction cancelled — nothing was uploaded.', cancelled: true }
      }
      throw err
    } finally {
      endJob(args.jobId)
    }

    const { id, webViewLink } = await uploadHtmlAsDoc(html, docName)

    // Draw the blue rules above/below each "Due by …" header via the Docs API — the one
    // part of the Blueprint spec the HTML importer can drop. Purely cosmetic, and the
    // document is already saved, so a failure here must not fail the whole extraction.
    const unfinished: FinishingFailure[] = []
    // First, because it rewrites each heading's settings: Google gives a heading made from HTML no
    // link id, so without this a heading link (from the outline, or the contents list) opens the top.
    try {
      await assignHeadingIds(id)
    } catch (e) {
      unfinished.push({ missing: 'the links to each heading (heading links open the top of the document)', error: e })
    }
    // Every extracted Doc: 0.3-inch margins, 1.15 line spacing and the Heading 4 spacing.
    try {
      await applyPageLayout(id, BLUEPRINT_LINE_SPACING)
    } catch (e) {
      unfinished.push({ missing: 'the 0.3-inch margins and 1.15 line spacing', error: e })
    }
    if (args.tool === 'content') {
      try {
        await applyDueHeaderBorders(id)
      } catch (e) {
        unfinished.push({ missing: 'the blue lines above and below the “Due by” headings', error: e })
      }
      // The Canvas tool name on each tool line, and each Blueprint icon marker, becomes the template's dropdown chip. Also
      // cosmetic: if it fails the document is still saved, with the names as plain red text.
      try {
        await applyToolChips(id)
      } catch (e) {
        unfinished.push({ missing: 'the dropdown menus on the Canvas tool names, icons and Due by headings (they stay plain text)', error: e })
      }
    }

    // The clean document's contents list is plain paragraphs until this links them to the
    // headings. Cosmetic like the borders: the document is saved, so a failure is a note.
    if (args.tool === 'clean') {
      try {
        await applyPageBreaks(id, cleanHeadings)
      } catch (e) {
        unfinished.push({ missing: 'the page breaks before each module and activity', error: e })
      }
      try {
        await linkContentsToHeadings(id)
      } catch (e) {
        unfinished.push({ missing: 'the links from the contents list to the headings', error: e })
      }
    }
    const borderNote = finishingTouchNote(unfinished)

    await openInBrowser(webViewLink)
    return {
      ok: true,
      message: 'Created in your Google Drive and opened in your browser.' + borderNote,
      webViewLink,
    }
  },
)

// ─── App lifecycle ────────────────────────────────────────────────────────────

app.whenReady().then(() => {
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
