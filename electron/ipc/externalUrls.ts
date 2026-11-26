/**
 * Which web addresses the app will hand to the person's browser.
 *
 * An unfiltered "open this link" is a phishing channel: any text the app shows that looks like a
 * link (an error message, a course name) could send someone to a look-alike site. So the app opens
 * only the places it actually sends people to: Google (the consent screen, the finished document,
 * the console pages named in setup errors), Canvas, the project's page on GitHub, and the support
 * pages. Kept free of Electron imports so it can be unit tested.
 */
const EXACT_HOSTS = new Set([
  'docs.google.com',
  'drive.google.com',
  'sheets.google.com',
  'accounts.google.com',
  'myaccount.google.com',
  'console.cloud.google.com',
  'console.developers.google.com',
  'github.com',
  'community.instructure.com',
  'boisestatecanvas.instructure.com',
  'boisestateecampus.atlassian.net',
])

/**
 * `canvasHosts` adds the Canvas sites the person has approved this session (see confirmCanvasHost
 * in main.ts). Anyone can make a site on instructure.com or atlassian.net, so those are not
 * allowed wholesale: only Boise State's own, and a Canvas site the person chose to use.
 */
export function isAllowedExternalUrl(url: string, canvasHosts: Iterable<string> = []): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false
  const host = parsed.hostname.toLowerCase()
  if (EXACT_HOSTS.has(host)) return true
  for (const h of canvasHosts) if (h.toLowerCase() === host && host.endsWith('.instructure.com')) return true
  return false
}
