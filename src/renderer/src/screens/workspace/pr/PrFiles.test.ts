import { describe, expect, it, vi } from 'vitest'
vi.mock('../../../store/AppStore', () => ({}))
vi.mock('../../../components/ui', () => ({}))
vi.mock('../../../lib/wsStore', () => ({ wsOpen: vi.fn() }))
vi.mock('../../../lib/webTabs', () => ({ openWeb: vi.fn() }))
import { treeOf } from './PrFiles'

describe('the files as a tree', () => {
  it('groups files by folder, folding folders that only hold one folder', () => {
    const t = treeOf([
      { path: 'src/lib/a.ts', additions: 1, deletions: 0 },
      { path: 'src/lib/b.ts', additions: 1, deletions: 0 },
      { path: 'README.md', additions: 1, deletions: 0 }
    ])
    expect(t.files.map((f) => f.path)).toEqual(['README.md'])
    expect(t.dirs.map((d) => [d.name, d.files.length])).toEqual([['src/lib', 2]])
  })
})
