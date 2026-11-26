/**
 * What the linked extraction says about how much of the course each file holds.
 *
 * Each of the four files carries one line near the top: "whole course", or, when the person
 * chose items in the picker and this file therefore holds fewer than the course has, which kind
 * and how many of how many. The counts are per file, because choosing 12 of 38 items might take 6
 * of 8 rubrics and 3 of 3 quizzes. A file that ended up with everything says "whole course" even
 * when the selection was partial.
 */

export const WHOLE_COURSE = 'Linked extraction · whole course'

/**
 * The line for one file. `noun` is plural ("items", "quizzes", "rubrics", "settings tables").
 * Partial only when `partial` is set and the file holds fewer than the course total.
 */
export function scopeLine(noun: string, shown: number, total: number, partial: boolean): string {
  if (!partial || shown >= total) return WHOLE_COURSE
  return `Linked extraction · selected ${noun} only (${shown} of ${total}). This file does not include everything in the course.`
}

/** Whether a scope line describes a partial file. */
export function isPartial(line: string): boolean {
  return line !== WHOLE_COURSE
}

/** A file's name in Drive: "Course — Linked Extraction — Rubrics", plus "(selected items)" when partial. */
export function linkedFileName(courseName: string, kind: string, partial: boolean): string {
  return `${courseName} — Linked Extraction — ${kind}${partial ? ' (selected items)' : ''}`
}
