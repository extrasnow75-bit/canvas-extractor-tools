import { shell } from 'electron'
import { getAccessToken } from './googleAuth'
import { googleApiMessage, googleFetch } from './googleMessages'
import { isAllowedExternalUrl } from './externalUrls'

const UPLOAD_ENDPOINT =
  'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink'

/**
 * Upload an HTML string to the user's Google Drive, converting it to a native Google Doc
 * (target mimeType application/vnd.google-apps.document). Returns the file id + view link.
 * Only touches files this app creates — the drive.file scope grants nothing more.
 */
export async function uploadHtmlAsDoc(
  html: string,
  name: string,
): Promise<{ id: string; webViewLink: string }> {
  const accessToken = await getAccessToken()
  const boundary = `canvasextractor${Date.now()}`

  const body =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify({ name, mimeType: 'application/vnd.google-apps.document' }) +
    `\r\n--${boundary}\r\n` +
    'Content-Type: text/html; charset=UTF-8\r\n\r\n' +
    html +
    `\r\n--${boundary}--`

  const res = await googleFetch(UPLOAD_ENDPOINT, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': `multipart/related; boundary=${boundary}`,
    },
    body,
  })

  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(googleApiMessage('Drive', 'saving the file to Google Drive', res.status, detail))
  }

  return (await res.json()) as { id: string; webViewLink: string }
}

/**
 * Open a Google file in the browser. The link comes from Google's own reply, but it still goes
 * through the same https-and-known-host check as every other link the app opens.
 */
export async function openInBrowser(url: string): Promise<void> {
  if (!isAllowedExternalUrl(url)) return
  await shell.openExternal(url)
}
