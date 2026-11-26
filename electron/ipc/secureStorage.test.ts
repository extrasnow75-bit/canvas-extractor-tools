import { afterEach, describe, expect, it, vi } from 'vitest'

const backend = vi.fn(() => 'gnome_libsecret')
vi.mock('electron', () => ({
  safeStorage: { isEncryptionAvailable: () => true, getSelectedStorageBackend: () => backend() },
}))
const { canStoreSecurely } = await import('./secureStorage')

const realPlatform = process.platform
afterEach(() => Object.defineProperty(process, 'platform', { value: realPlatform }))

describe('canStoreSecurely', () => {
  it('trusts a real keyring on Linux', () => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    backend.mockReturnValue('gnome_libsecret')
    expect(canStoreSecurely()).toBe(true)
  })

  it('refuses Linux’s built-in fallback password, which protects nothing', () => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    backend.mockReturnValue('basic_text')
    expect(canStoreSecurely()).toBe(false)
  })

  it('trusts Windows and macOS protection', () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    backend.mockReturnValue('basic_text')
    expect(canStoreSecurely()).toBe(true)
  })
})
