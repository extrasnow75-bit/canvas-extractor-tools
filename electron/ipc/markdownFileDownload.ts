/**
 * Downloads one course file. Kept apart from the Canvas request helpers because a file's address is
 * signed by Canvas and may sit on another host, so the Canvas token is deliberately not sent with it.
 * A GET and nothing else: the folder export never writes to Canvas.
 */
import { MAX_FILE_BYTES } from './markdownFiles'

const TIMEOUT_MS = 60_000

export async function downloadFile(url: string): Promise<Uint8Array> {
  if (!/^https:\/\//i.test(url)) throw new Error('the download address is not https')
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch {
    throw new Error('could not reach Canvas to download it')
  }
  if (!res.ok) throw new Error(`Canvas refused the download (error ${res.status})`)
  const buf = new Uint8Array(await res.arrayBuffer())
  // The listed size can be wrong or missing, so the real one is checked too.
  if (buf.byteLength > MAX_FILE_BYTES) throw new Error(`it is larger than the ${MAX_FILE_BYTES / 1048576} MB limit for one file`)
  return buf
}
