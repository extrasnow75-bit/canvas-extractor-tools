import { getAccessToken } from './googleAuth'
import { googleApiMessage, googleFetch } from './googleMessages'
import { SettingsData } from './settingsExport'
import {
  cellValue,
  formulaLink,
  hyperlinkFormula,
  infoTabRows,
  INFO_TAB_TITLE,
  linkRuns,
  sheetRangeA1,
  valueCellA1,
  sheetsFormatRequests,
  validationRuns,
  apiColor,
  type ExtractionInfo,
} from './sheetsLayout'
import { apiNotEnabledMessage } from './googleSheetsErrors'

/**
 * Builds a Google Sheet from a course's extracted settings data — one tab per item, laid
 * out as the eCampus "Settings Table" template: column A holds the label, column B the
 * value, with real tickable checkboxes and dropdown validation on the rows that call for
 * them.
 *
 * Unlike the Docs path (upload HTML, let Drive convert it), there is no template file this
 * app copies — every tab is built from settingsTemplates.ts, the same source of truth the
 * local .xlsx export in settingsExport.ts uses. That keeps the two output formats from
 * silently drifting apart, and needs no template asset shipped with the app.
 *
 * Scope note: like the Docs and Drive-upload paths, the Sheets API accepts `drive.file` for
 * a spreadsheet this app itself created, so no extra OAuth scope is needed.
 */

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets'

/**
 * How many requests to put in one spreadsheets:batchUpdate call.
 *
 * A whole course's formatting used to go in a single call. With ~25 validation rows per tab
 * plus five formatting requests, a forty-item course reached well over a thousand nested
 * requests in one HTTP call — the size at which Sheets starts answering with timeouts and
 * 500s rather than doing the work. Chunking also scopes a failure to one batch instead of
 * losing every tab's formatting at once.
 */
const BATCH_CHUNK = 200

interface SheetsApiSheet {
  properties: { sheetId: number; title: string }
}

async function sheetsFetch(url: string, accessToken: string, init?: RequestInit): Promise<unknown> {
  const res = await googleFetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    const friendly = apiNotEnabledMessage(detail)
    if (friendly) throw new Error(friendly)
    throw new Error(googleApiMessage('Sheets', 'creating the Google Sheet', res.status, detail))
  }
  return res.json()
}

/**
 * A value cell holding several links — one line per item on a combined tab (the comprehensive
 * extraction's Quiz Questions row). Written after the values, as rich text, because a plain
 * value can carry only one link.
 */
export interface LinkedCell {
  /** Index into `data.tabs`. */
  tab: number
  /** Index into that tab's template rows. */
  row: number
  text: string
  links: Array<{ start: number; end: number; uri: string }>
}

export async function createSettingsSpreadsheet(
  data: SettingsData,
  title: string,
  linkedCells: LinkedCell[] = [],
  /** When given, an Extraction Info tab goes first: the course, its address and when it was extracted. */
  info?: ExtractionInfo,
  /** The colour of each data tab's label at the bottom of the Sheet, as six hex digits, or none. */
  tabColor?: (index: number) => string | undefined,
): Promise<{ id: string; webViewLink: string; sheetIds: number[]; infoSheetId?: number }> {
  const accessToken = await getAccessToken()

  const created = (await sheetsFetch(SHEETS_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title },
      sheets: [
        ...(info ? [{ properties: { title: infoTitle(data), gridProperties: { columnCount: 2 } } }] : []),
        ...data.tabs.map((tab, i) => {
          const color = tabColor?.(i)
          return { properties: { title: tab.title, ...(color ? { tabColorStyle: { rgbColor: apiColor(color) } } : {}) } }
        }),
      ],
    }),
  })) as { spreadsheetId: string; spreadsheetUrl: string; sheets: SheetsApiSheet[] }

  const spreadsheetId = created.spreadsheetId
  const formatRequests: unknown[] = []
  const valueRanges: Array<{ range: string; values: (string | boolean)[][] }> = []

  // The data tabs come after the Extraction Info tab when there is one.
  const dataSheets = info ? created.sheets.slice(1) : created.sheets
  const infoSheetId = info ? created.sheets[0].properties.sheetId : undefined
  if (info && infoSheetId !== undefined) await writeInfoTab(spreadsheetId, infoSheetId, info, accessToken)

  data.tabs.forEach((tab, i) => {
    const sheetId = dataSheets[i].properties.sheetId

    formatRequests.push(...sheetsFormatRequests(sheetId, tab.template.rows, tab.values))

    for (const run of validationRuns(tab.template.rows)) {
      const range = {
        sheetId,
        startRowIndex: run.startRowIndex,
        endRowIndex: run.endRowIndex,
        startColumnIndex: 1,
        endColumnIndex: 2,
      }
      formatRequests.push({
        setDataValidation: {
          range,
          rule:
            run.kind === 'checkbox'
              ? { condition: { type: 'BOOLEAN' }, strict: true, showCustomUi: true }
              : {
                  condition: {
                    type: 'ONE_OF_LIST',
                    values: ['Choose from dropdown', ...(run.options ?? [])].map((v) => ({
                      userEnteredValue: v,
                    })),
                  },
                  strict: false,
                  showCustomUi: true,
                },
        },
      })
    }

    const grid: (string | boolean)[][] = [[tab.heading, '']]
    for (const row of tab.template.rows) {
      grid.push(row.kind === 'note' ? [row.label, ''] : [row.label, cellValue(row, tab.values)])
    }
    valueRanges.push({ range: sheetRangeA1(tab.title, grid.length), values: grid })
  })

  for (let i = 0; i < formatRequests.length; i += BATCH_CHUNK) {
    await sheetsFetch(`${SHEETS_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ requests: formatRequests.slice(i, i + BATCH_CHUNK) }),
    })
  }

  // RAW, deliberately, not USER_ENTERED.
  //
  // USER_ENTERED parses every string cell as though a person had typed it, so a leading =, +,
  // - or @ starts a formula. Half the values here are Canvas free text a course author
  // controls — item titles (which become the tab heading), assignment group names, the quiz
  // access code — so an assignment named `=HYPERLINK(…)` or `=IMPORTXML(…)` would run the
  // moment a reviewer opened the sheet: a spoofed link, or a way to read other cells back out
  // to another host. These files are made to be passed round for QA, which is exactly the
  // audience that would trust them.
  //
  // Nothing here needs Sheets to parse anything. Checkbox rows send real JSON booleans, which
  // are stored as booleans under RAW too and still render as tick boxes via the BOOLEAN
  // validation set above; the cost is only that a number like "50" is stored as text.
  await sheetsFetch(`${SHEETS_BASE}/${spreadsheetId}/values:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({ valueInputOption: 'RAW', data: valueRanges }),
  })

  // Links to a heading inside a Google Doc, as HYPERLINK formulas. USER_ENTERED is needed for a
  // formula to be one; it is used only for these cells, whose text hyperlinkFormula has made safe.
  const formulas: Array<{ range: string; values: string[][] }> = []
  for (const tab of data.tabs) {
    tab.template.rows.forEach((row, ri) => {
      const link = formulaLink(row, tab.values)
      if (!link) return
      const formula = hyperlinkFormula(link, String(cellValue(row, tab.values)))
      if (formula) formulas.push({ range: valueCellA1(tab.title, ri), values: [[formula]] })
    })
  }
  if (formulas.length > 0) {
    await sheetsFetch(`${SHEETS_BASE}/${spreadsheetId}/values:batchUpdate`, accessToken, {
      method: 'POST',
      body: JSON.stringify({ valueInputOption: 'USER_ENTERED', data: formulas }),
    })
  }

  const sheetIds = dataSheets.map((sh) => sh.properties.sheetId)

  if (linkedCells.length > 0) {
    const requests = linkedCells.map((cell) => ({
      updateCells: {
        // +1: grid row 0 is the heading, so template row n sits on grid row n + 1.
        start: { sheetId: sheetIds[cell.tab], rowIndex: cell.row + 1, columnIndex: 1 },
        rows: [{ values: [{ userEnteredValue: { stringValue: cell.text }, textFormatRuns: linkRuns(cell) }] }],
        fields: 'userEnteredValue,textFormatRuns',
      },
    }))
    for (let i = 0; i < requests.length; i += BATCH_CHUNK) {
      await sheetsFetch(`${SHEETS_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
        method: 'POST',
        body: JSON.stringify({ requests: requests.slice(i, i + BATCH_CHUNK) }),
      })
    }
  }

  return { id: spreadsheetId, webViewLink: created.spreadsheetUrl, sheetIds, infoSheetId }
}

/** "Extraction Info", unless a settings tab already has that name. */
function infoTitle(data: SettingsData): string {
  const taken = new Set(data.tabs.map((t) => t.title.toLowerCase()))
  return taken.has(INFO_TAB_TITLE.toLowerCase()) ? `${INFO_TAB_TITLE} (app)` : INFO_TAB_TITLE
}

async function writeInfoTab(spreadsheetId: string, sheetId: number, info: ExtractionInfo, accessToken: string): Promise<void> {
  const rows = infoTabRows(info)
  await sheetsFetch(`${SHEETS_BASE}/${spreadsheetId}:batchUpdate`, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      requests: [
        { updateCells: { start: { sheetId, rowIndex: 0, columnIndex: 0 }, rows, fields: 'userEnteredValue,userEnteredFormat' } },
        {
          updateDimensionProperties: {
            range: { sheetId, dimension: 'COLUMNS', startIndex: 0, endIndex: 1 },
            properties: { pixelSize: 220 },
            fields: 'pixelSize',
          },
        },
        {
          updateDimensionProperties: {
            range: { sheetId, dimension: 'COLUMNS', startIndex: 1, endIndex: 2 },
            properties: { pixelSize: 520 },
            fields: 'pixelSize',
          },
        },
      ],
    }),
  })
}

/**
 * Rewrite the Extraction Info tab — the comprehensive extraction calls this once the content
 * document exists, so the tab can link to every file made in the run.
 */
export async function updateInfoTab(spreadsheetId: string, sheetId: number, info: ExtractionInfo): Promise<void> {
  await writeInfoTab(spreadsheetId, sheetId, info, await getAccessToken())
}
