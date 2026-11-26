import { safeStorage } from 'electron'

/**
 * Whether tokens can be stored encrypted. On Linux, Electron reports encryption as available even
 * when there is no keyring and it falls back to a fixed, built-in password ("basic_text"), which
 * protects nothing. That counts as unavailable here, so the app refuses to store a token rather
 * than store it as good as plain text. Windows and macOS always use the system's own protection.
 */
export function canStoreSecurely(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  if (process.platform !== 'linux') return true
  try {
    return safeStorage.getSelectedStorageBackend() !== 'basic_text'
  } catch {
    return false
  }
}
