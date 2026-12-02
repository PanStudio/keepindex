// Wall time of chunkText on a deterministic ~5 MB markdown-like text. Prints {"chunk_ms": <median>}.
import { chunkText } from '../server/local-index'

function buildText(targetBytes = 5 * 1024 * 1024): string {
  let seed = 0x5eed
  const rand = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 0x100000000)
  const words = ['index', 'search', 'vault', 'chunk', 'line', 'note', 'policy', 'loopback', 'retention', 'kestrel', 'orchard', 'heron']
  const parts: string[] = []
  let bytes = 0
  let n = 0
  while (bytes < targetBytes) {
    const third = bytes / targetBytes
    const eol = third > 0.33 && third < 0.66 ? '\r\n' : '\n'
    const r = rand()
    let line: string
    if (n % 40 === 0) line = `## Section ${n}`
    else if (r < 0.1) line = ''
    else if (r < 0.2 && third >= 0.66) line = `<div class="c${n % 7}"><p>${words[n % words.length]} <b>bold</b> text</p></div>`
    else {
      const len = 1 + Math.floor(rand() * 30)
      const w: string[] = []
      for (let i = 0; i < len; i++) w.push(words[Math.floor(rand() * words.length)]!)
      line = (r < 0.3 ? '- ' : '') + w.join(' ')
    }
    parts.push(line + eol)
    bytes += line.length + eol.length
    n++
  }
  return parts.join('')
}

const text = buildText()
chunkText(text, 900, 140, 'bench.md') // warm-up
const samples: number[] = []
for (let i = 0; i < 5; i++) {
  const t = performance.now()
  chunkText(text, 900, 140, 'bench.md')
  samples.push(performance.now() - t)
}
samples.sort((a, b) => a - b)
console.log(JSON.stringify({ chunk_ms: Number(samples[2]!.toFixed(3)) }))
