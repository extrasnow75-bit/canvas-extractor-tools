export interface Credentials {
  canvasToken: string
}

export type Tool = 'content' | 'clean' | 'quizzes' | 'rubrics' | 'settings'

/** Options only the clean course document has. */
export interface CleanOptions {
  /** Start each activity on a new page. */
  pageBreaks: boolean
  /** Show the Canvas tool name (Page, Assignment...) under each activity title. */
  toolLabels: boolean
}

export interface ExportResult {
  ok: boolean
  message: string
  webViewLink?: string
  cancelled?: boolean
  /** Nothing to extract (a course with no quizzes, say): not a failure. */
  empty?: boolean
}

export interface GoogleStatus {
  signedIn: boolean
  email?: string
  name?: string
  picture?: string
}

/** What a check of the stored Google sign-in found. 'checking' is the app waiting for the answer. */
export type GoogleCheck = 'valid' | 'expired' | 'unknown' | 'none'
export type GoogleCheckState = GoogleCheck | 'checking'

export interface PickerItem {
  id: string
  label: string
  group?: string
}

export interface ListItemsResult {
  ok: boolean
  items?: PickerItem[]
  message?: string
}

export interface CourseNameResult {
  ok: boolean
  name?: string
  /** Department and number only, e.g. "RESPCARE 560". Absent when the code has no such shape. */
  code?: string
  message?: string
}

/**
 * Outcome of a check the user asked for. 'check-failed' is kept distinct from 'up-to-date'
 * on purpose: telling someone they are current when the request never reached GitHub turns
 * an unknown into a false reassurance.
 */
export type ManualCheckResult =
  | { state: 'update-available'; current: string; latest: string }
  | { state: 'up-to-date'; current: string }
  | { state: 'check-failed'; current: string }

// Typed window.api bridge (mirrors preload.ts)
declare global {
  interface Window {
    api: {
      app: {
        /** 'darwin' | 'win32' | 'linux' — read synchronously during the first render. */
        platform: string
        version(): Promise<string>
        /** Resolves to null when up to date, offline, or the check fails. */
        checkUpdate(): Promise<{ version: string } | null>
        /** User-initiated check. Always hits the network, and distinguishes a failed check. */
        checkUpdateNow(): Promise<ManualCheckResult>
        openReleases(): Promise<void>
        getHideLocalSaveNotice(): Promise<boolean>
        setHideLocalSaveNotice(hide: boolean): Promise<void>
        getZoom(): Promise<{ level: number; min: number; max: number }>
        stepZoom(delta: number): Promise<number>
        resetZoom(): Promise<number>
        showExportedFolder(folderPath: string): Promise<boolean>
        showSavedFile(filePath: string): Promise<boolean>
        onZoomChanged(callback: (level: number) => void): () => void
      }
      credentials: {
        save(creds: Record<string, string>): Promise<void>
        load(): Promise<Record<string, string>>
        clear(): Promise<void>
      }
      dialog: {
        saveFile(opts: { defaultName: string; ext: string; label: string }): Promise<string | null>
        chooseFolder(opts: { title: string }): Promise<string | null>
      }
      canvas: {
        /** 'unknown' means the check itself failed (offline, Canvas down) — not a verdict. */
        verifyToken(args: {
          token: string
          courseUrl?: string
        }): Promise<'valid' | 'expired' | 'unknown'>
        exportContent(args: {
          courseUrl: string
          token: string
          savePath: string
          selectedIds?: string[]
          jobId?: string
        }): Promise<ExportResult>
        exportClean(args: {
          courseUrl: string
          token: string
          savePath: string
          selectedIds?: string[]
          jobId?: string
          options?: CleanOptions
        }): Promise<ExportResult>
        exportQuizzes(args: {
          courseUrl: string
          token: string
          savePath: string
          selectedIds?: string[]
          jobId?: string
        }): Promise<ExportResult>
        exportRubrics(args: {
          courseUrl: string
          token: string
          savePath: string
          selectedIds?: string[]
          jobId?: string
        }): Promise<ExportResult>
        exportSettings(args: {
          courseUrl: string
          token: string
          savePath: string
          selectedIds?: string[]
          jobId?: string
        }): Promise<ExportResult>
        exportMarkdown(args: {
          courseUrl: string
          token: string
          folderPath: string
          moduleIds?: string[]
          jobId?: string
        }): Promise<ExportResult & { folderPath?: string }>
        exportImscc(args: {
          courseUrl: string
          token: string
          savePath: string
          jobId?: string
        }): Promise<ExportResult>
        comprehensivePlan(args: {
          courseUrl: string
          token: string
          selectedIds?: string[]
          jobId?: string
        }): Promise<ComprehensivePlanResult>
        comprehensiveBuild(args: {
          planId: string
          courseUrl: string
          token: string
          tabs: Array<{ name: string; itemKeys: string[] }>
          jobId?: string
        }): Promise<ComprehensiveBuildResult>
        exportToDrive(args: {
          tool: Tool
          courseUrl: string
          token: string
          selectedIds?: string[]
          jobId?: string
          options?: CleanOptions
        }): Promise<ExportResult>
        cancelExport(jobId: string): Promise<boolean>
        onExportProgress(
          callback: (data: { jobId: string; done: number; total: number }) => void,
        ): () => void
        getCourseName(args: { courseUrl: string; token: string }): Promise<CourseNameResult>
        listModules(args: { courseUrl: string; token: string }): Promise<ListModulesResult>
        listCourses(args: { site: string; token: string }): Promise<ListCoursesResult>
        listItems(args: { tool: Tool; courseUrl: string; token: string }): Promise<ListItemsResult>
      }
      google: {
        signIn(options?: { useAnotherAccount?: boolean }): Promise<GoogleStatus>
        cancelSignIn(): Promise<boolean>
        signOut(): Promise<void>
        status(): Promise<GoogleStatus>
        verify(): Promise<GoogleCheck>
        /** Fires when a stored sign-in turns out to be dead. Returns an unsubscribe function. */
        onSignedOut(callback: () => void): () => void
      }
    }
  }
}

export interface CourseChoice {
  id: string
  name: string
  code: string
  role: 'teacher' | 'ta' | 'designer' | 'admin'
  /** The role's name in Canvas, for the badge (a custom role such as "Course Administrator" is not "Teacher"). */
  roleLabel: string
  term: string
  termStart: string | null
  ended: boolean
  blueprint: boolean
}

export type ListCoursesResult =
  | { ok: true; site: string; courses: CourseChoice[]; truncated?: boolean }
  | { ok: false; message: string }

export type ListModulesResult =
  | { ok: true; modules: Array<{ id: string; name: string; itemCount: number }> }
  | { ok: false; message: string }

/** The linked extraction's proposed settings tabs (electron/ipc/comprehensivePlan.ts). */
export interface PlanItem {
  key: string
  label: string
  kind: string
}
export interface PlanTab {
  id: string
  kind: string
  name: string
  itemKeys: string[]
}
export interface NearMatch {
  itemKey: string
  tabId: string
  diffs: Array<{ label: string; here: string; there: string }>
}
export type ComprehensivePlanResult =
  | {
      ok: true
      planId: string
      courseName: string
      items: PlanItem[]
      /** Items with matching settings grouped. */
      tabs: PlanTab[]
      near: NearMatch[]
      /** One tab per item. */
      separate: PlanTab[]
      /** Whether the build will make the quiz questions and rubrics documents. */
      files: { quizzes: boolean; rubrics: boolean }
    }
  | { ok: false; message: string; cancelled?: boolean }
export type ComprehensiveBuildResult =
  | { ok: true; message: string; links: { content: string; settings: string; quizzes?: string; rubrics?: string }; tabCount: number }
  | { ok: false; message: string; cancelled?: boolean }
