import { describe, expect, it } from 'vitest'
import { mdToHtml } from './sharePage'

describe('a task page’s Markdown', () => {
  it('turns the usual Markdown into HTML, and keeps HTML in the text as text', () => {
    expect(mdToHtml('## Steps\n- **one** `a<b>`\n- [x] two')).toBe('<h4>Steps</h4>\n<ul>\n<li><strong>one</strong> <code>a&lt;b&gt;</code></li>\n<li class="task">☑ two</li>\n</ul>')
    expect(mdToHtml('```ts\nconst x = 1 < 2\n```')).toBe('<pre><code>const x = 1 &lt; 2</code></pre>')
    expect(mdToHtml('See [docs](https://x.io) <script>')).toBe('<p>See <a href="https://x.io">docs</a> &lt;script&gt;</p>')
  })

  it('makes tables', () => {
    expect(mdToHtml('| a | b |\n|---|---|\n| 1 | `2` |\nafter')).toBe('<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td><code>2</code></td></tr></tbody></table>\n<p>after</p>')
  })

  it('puts the pictures in (local ones it has), and names the others', () => {
    const images = new Map([['/tmp/a.png', 'data:image/png;base64,AA']])
    expect(mdToHtml('![shot](/tmp/a.png)', images)).toBe('<p><img src="data:image/png;base64,AA" alt="shot"></p>')
    expect(mdToHtml('![gone](/tmp/b.png)')).toBe('<p><span class="muted">[image: gone]</span></p>')
  })
})
