import { describe, it, expect } from 'vitest'
import { findFileRefs, folderParts, planFiles, MAX_FILE_BYTES } from './markdownFiles'

describe('findFileRefs', () => {
  it('finds this course’s files in links and images, whatever follows the id', () => {
    const t = '<img src="/courses/7/files/11/preview"> [x](https://s.instructure.com/courses/7/files/12/download?download_frd=1) /courses/9/files/13 /courses/7/files/11'
    expect([...findFileRefs(t, '7')].sort()).toEqual(['11', '12'])
  })
  it('handles no text', () => {
    expect(findFileRefs(null, '7').size).toBe(0)
  })
})

describe('folderParts', () => {
  it('drops the course’s own top folder and makes the rest safe to write', () => {
    expect(folderParts('course files/Images/Week: 1')).toEqual(['Images', 'Week- 1'].map((x) => folderParts(`course files/${x}`)[0]))
    expect(folderParts('course files')).toEqual([])
    expect(folderParts(null)).toEqual([])
  })
})

describe('planFiles', () => {
  const folders = [{ id: 1, full_name: 'course files' }, { id: 2, full_name: 'course files/Images' }]
  const files = [
    { id: 11, display_name: 'diagram.png', folder_id: 2, size: 1000, url: 'https://f.example.com/11' },
    { id: 12, display_name: 'diagram.png', folder_id: 2, size: 1000, url: 'https://f.example.com/12' },
    { id: 13, display_name: 'notes.pdf', folder_id: 1, size: 500, url: 'https://f.example.com/13' },
    { id: 14, display_name: 'movie.mp4', folder_id: 1, size: MAX_FILE_BYTES + 1, url: 'https://f.example.com/14' },
    { id: 15, display_name: 'locked.pdf', folder_id: 1, size: 5, url: null },
  ]
  const plan = planFiles(new Set(['11', '12', '13', '14', '15', '99']), files, folders)

  it('keeps Canvas’s folders and gives clashing names a number', () => {
    expect(plan.download.map((f) => f.key)).toEqual(['files/Images/diagram.png', 'files/Images/diagram-2.png', 'files/notes.pdf'])
  })
  it('says why a file is left out', () => {
    const why = Object.fromEntries(plan.left.map((l) => [l.title, l.reason]))
    expect(why['movie.mp4']).toContain('over the 25 MB limit')
    expect(why['locked.pdf']).toContain('no download address')
    expect(why['file 99']).toContain('does not list it')
  })
})
