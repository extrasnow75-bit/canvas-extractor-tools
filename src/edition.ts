/**
 * Which version of the app this is. The test-build workflow sets VITE_EDITION from the branch:
 * "experimental" for the experimental branch, nothing for private (and all-tools).
 *
 * The experimental version leaves out the two tools that save to the computer (Course export and
 * Markdown extraction). Their code stays in every branch so the branches can share changes
 * freely; only what is shown differs.
 */
const edition = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_EDITION

export const SHOW_FILE_TOOLS = edition !== 'experimental'
