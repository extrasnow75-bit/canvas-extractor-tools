import React from 'react'

/**
 * The blue banner and the workflow icons, matching Canvas Rubric Creator so the IDS Toolkit apps
 * look like one family: Boise State blue, Inter in heavy bold, a centred title and tagline, and
 * "Part of the IDS TOOLKIT" on the right. No version number: the Help Center shows it.
 *
 * The banner is also the window's title bar (the native one is hidden in electron/main.ts), so it
 * is the drag region, and the side padding leaves room for the window controls: macOS draws its
 * traffic lights top-left, Windows and Linux draw minimise/maximise/close top-right.
 */

const isMac = typeof window !== 'undefined' && window.api?.app?.platform === 'darwin'

/**
 * Room kept clear for the window controls, in screen pixels at 100% text size: Windows' three
 * caption buttons on the right, macOS's traffic lights on the left. The controls do not change
 * size with the app's text size, but CSS pixels do, so the clearance is divided by the zoom
 * factor. Without that, at the smallest text size "Part of the IDS TOOLKIT" slid under the
 * minimise button and showed as "Part of the IDS TC".
 */
const CONTROLS_CLEARANCE = isMac ? 96 : 160

/** The window's zoom factor (1.2 ** level), following the text-size buttons and shortcuts. */
function useZoomFactor(): number {
  const [level, setLevel] = React.useState(0)
  React.useEffect(() => {
    const zoom = window.api?.app
    if (!zoom?.getZoom || !zoom.onZoomChanged) return
    let live = true
    zoom.getZoom().then((z) => { if (live) setLevel(z.level) }).catch(() => {})
    const stop = zoom.onZoomChanged((next) => setLevel(next))
    return () => { live = false; stop() }
  }, [])
  return 1.2 ** level
}

export function AppBanner({ title, tagline }: { title: string; tagline: string }) {
  const clearance = `${Math.round(CONTROLS_CLEARANCE / useZoomFactor())}px`
  return (
    <header
      className="bg-[#0033a0] text-white py-6 px-8 sm:px-12 flex items-center justify-center shadow-lg z-50 relative flex-shrink-0"
      style={{ WebkitAppRegion: 'drag', ...(isMac ? { paddingLeft: clearance } : { paddingRight: clearance }) } as unknown as React.CSSProperties}
    >
      <div className="text-center">
        <h1 className="text-xl font-black m-0">{title}</h1>
        <p className="text-xs text-blue-100 m-0">{tagline}</p>
      </div>
      {/* Hidden at narrow widths on Windows and Linux, where it would slide under the window controls. */}
      <p
        className={`text-xs text-blue-200 font-medium absolute m-0 ${isMac ? 'right-8 sm:right-12' : 'hidden lg:block'}`}
        style={isMac ? undefined : { right: clearance }}
      >
        Part of the IDS TOOLKIT
      </p>
    </header>
  )
}

/** One step of the workflow: a white 40px tile, as in Canvas Rubric Creator's ribbon. */
export function RibbonIcon({ children }: { children: React.ReactNode }) {
  return (
    <span className="w-10 h-10 rounded-lg border border-gray-100 shadow-sm flex items-center justify-center bg-white shrink-0">
      {children}
    </span>
  )
}

export function RibbonArrow() {
  return (
    <svg className="w-4 h-4 text-gray-600 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true" focusable="false">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M13 7l5 5m0 0l-5 5m5-5H6" />
    </svg>
  )
}

/** The workflow row. `label` is what a screen reader hears for the whole row. */
export function RibbonSteps({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="hidden sm:flex items-center gap-3" role="img" aria-label={label}>
      {children}
    </div>
  )
}

/** A Google Doc. */
export function GoogleDocMark() {
  return (
    <svg viewBox="0 0 24 32" width="22" height="29" aria-hidden="true" focusable="false">
      <path d="M2.5 0h13L24 8.5V29.5A2.5 2.5 0 0 1 21.5 32h-19A2.5 2.5 0 0 1 0 29.5v-27A2.5 2.5 0 0 1 2.5 0z" fill="#4285F4" />
      <path d="M15.5 0L24 8.5h-6A2.5 2.5 0 0 1 15.5 6z" fill="#A1C2FA" />
      <rect x="5.5" y="14" width="13" height="1.8" rx=".5" fill="#fff" />
      <rect x="5.5" y="18" width="13" height="1.8" rx=".5" fill="#fff" />
      <rect x="5.5" y="22" width="13" height="1.8" rx=".5" fill="#fff" />
      <rect x="5.5" y="26" width="8.5" height="1.8" rx=".5" fill="#fff" />
    </svg>
  )
}

const ANGLES = [0, 45, 90, 135, 180, 225, 270, 315]

/** The Canvas mark in Canvas red, drawn as in Canvas Rubric Creator's CanvasLogo. */
export function CanvasMark() {
  return (
    <svg viewBox="0 0 100 100" width="24" height="24" aria-hidden="true" focusable="false">
      <g fill="#E63027">
        {ANGLES.map((a) => (
          <path key={`p${a}`} d="M 38 14 A 12 12 0 0 0 62 14 Z" transform={`rotate(${a},50,50)`} />
        ))}
        {ANGLES.map((a) => (
          <circle key={`c${a}`} cx="50" cy="28" r="5" transform={`rotate(${a + 22.5},50,50)`} />
        ))}
      </g>
    </svg>
  )
}
