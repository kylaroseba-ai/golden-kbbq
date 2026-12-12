// SCHED-1: a small .xlsx reader (no library) — enough for Taft's schedule workbook.
// An .xlsx is a ZIP of XML files; we read the sheets' cell values (text and numbers), not formatting.

export type Cell = string | number | null
export type Sheet = { name: string; rows: Cell[][] }

const td = new TextDecoder()

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream('deflate-raw')
  const out = new Response(new Blob([data as BlobPart]).stream().pipeThrough(ds))
  return new Uint8Array(await out.arrayBuffer())
}

/** Files inside a ZIP, by path. */
export async function unzip(buf: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const b = new Uint8Array(buf), v = new DataView(buf)
  let eocd = -1
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65_557); i--) if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break }
  if (eocd < 0) throw new Error('Not an Excel (.xlsx) file.')
  const n = v.getUint16(eocd + 10, true)
  let p = v.getUint32(eocd + 16, true)
  const files = new Map<string, Uint8Array>()
  for (let k = 0; k < n; k++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('The Excel file looks damaged.')
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true)
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true), off = v.getUint32(p + 42, true)
    const name = td.decode(b.subarray(p + 46, p + 46 + nlen))
    const start = off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true)
    const raw = b.subarray(start, start + csize)
    if (method === 0) files.set(name, raw)
    else if (method === 8) files.set(name, await inflate(raw))
    p += 46 + nlen + xlen + clen
  }
  return files
}

const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d))).replace(/&amp;/g, '&')
const texts = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unesc(m[1])).join('')
const colIndex = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1 }

/** All sheets with their cell values, in workbook order. */
export async function readXlsx(buf: ArrayBuffer): Promise<Sheet[]> {
  const files = await unzip(buf)
  const get = (path: string) => { const f = files.get(path); return f ? td.decode(f) : '' }
  const shared = [...get('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]))
  const rels = new Map([...get('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)].map((m) => {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1] ?? '', target = /Target="([^"]+)"/.exec(m[0])?.[1] ?? ''
    return [id, target.startsWith('/') ? target.slice(1) : `xl/${target}`] as [string, string]
  }))
  const sheets: Sheet[] = []
  for (const m of get('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)) {
    const name = unesc(/name="([^"]*)"/.exec(m[0])?.[1] ?? '')
    const rid = /r:id="([^"]+)"/.exec(m[0])?.[1] ?? ''
    const xml = get(rels.get(rid) ?? '')
    const rows: Cell[][] = []
    for (const r of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
      const rn = Number(/r="(\d+)"/.exec(r[1])?.[1] ?? rows.length + 1) - 1
      const row: Cell[] = []
      for (const c of r[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /r="([A-Z]+\d+)"/.exec(c[1])?.[1]
        const t = /t="([^"]+)"/.exec(c[1])?.[1]
        const body = c[2] ?? ''
        const vv = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1]
        const val: Cell = t === 's' ? shared[Number(vv)] ?? null : t === 'inlineStr' ? texts(body) : t === 'str' || t === 'b' || t === 'e' ? (vv != null ? unesc(vv) : null)
          : vv != null ? Number(vv) : null
        row[ref ? colIndex(ref) : row.length] = val
      }
      rows[rn] = Array.from(row, (x) => x ?? null)
    }
    sheets.push({ name, rows: Array.from(rows, (x) => x ?? []) })
  }
  return sheets
}
