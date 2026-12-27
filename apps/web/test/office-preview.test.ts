import { strToU8, zipSync } from 'fflate'
import { expect, test } from 'vitest'
import { officeParts } from '@pitter/protocol/office-zip'
import { pages } from '../src/preview/DocumentFrame.js'
import { csv, sheets } from '../src/preview/sheets.js'
const signal = new AbortController().signal
const archive = (files: Record<string, string>) =>
  new Uint8Array(zipSync(Object.fromEntries(Object.entries(files).map(([key, value]) => [key, strToU8(value)]))))
test('CSV handles BOM, multiline quoted fields, CP949 and the row cap', () => {
  expect(csv(strToU8('\ufeff"a,b","x""y\nz"\r\n2,3'))[0]?.rows).toEqual([
    ['a,b', 'x"y\nz'],
    ['2', '3'],
  ])
  expect(csv(new Uint8Array([0xc7, 0xd1]))[0]?.rows).toEqual([['한']])
  const [big] = csv(strToU8('1\n'.repeat(50001)))
  expect(big?.rows).toHaveLength(50000)
  expect(big?.partial).toBe(true)
})
test('xlsx follows the workbook relationships, preserves empty columns and never evaluates formulas', async () => {
  const bytes = archive({
    'xl/workbook.xml': '<workbook xmlns:r="urn:r"><sheet name="Sales" r:id="a"/></workbook>',
    'xl/_rels/workbook.xml.rels': '<rels><Relationship Id="a" Target="worksheets/sheet2.xml"/></rels>',
    'xl/sharedStrings.xml': '<sst><si><t>Test</t></si></sst>',
    'xl/worksheets/sheet2.xml':
      '<sheet><row><c r="B1" t="s"><v>0</v></c><c><f>external()</f><v>2</v></c></row></sheet>',
  })
  const [sheet] = await sheets(bytes, 'x.xlsx', signal)
  expect(sheet?.name).toBe('Sales')
  expect(sheet?.rows[0]).toEqual([undefined, 'Test', '2'])
})
test('only inert text is copied from a DOCX with external images and embedded markup', async () => {
  const [html] = await pages(
    archive({
      'word/document.xml': '<doc><p><t>&lt;script&gt;</t><blip embed="x"/><ScRiPt>bad()</ScRiPt></p></doc>',
      'word/_rels/document.xml.rels':
        '<rels><Relationship Id="x" TargetMode="External" Target="https://invalid.test/x.png"/></rels>',
    }),
    'docx',
    signal,
  )
  expect(html).toContain('&lt;script&gt;')
  const doc = new DOMParser().parseFromString(html!, 'text/html')
  expect(doc.querySelector('script, img')).toBeNull()
  expect(html).not.toContain('invalid.test')
  expect(html).not.toContain('bad()')
  expect(html).toContain("default-src 'none'")
})
test('HWPX sections and PPTX slides are ordered by section number and presentation relationships', async () => {
  const hwpx = await pages(
    archive({ 'Contents/section10.xml': '<p><t>last</t></p>', 'Contents/section2.xml': '<p><t>first</t></p>' }),
    'hwpx',
    signal,
  )
  expect(hwpx[0]).toContain('first')
  const pptx = await pages(
    archive({
      'ppt/presentation.xml':
        '<presentation xmlns:r="urn:r"><sldId id="1" r:id="b"/><sldId id="2" r:id="a"/></presentation>',
      'ppt/_rels/presentation.xml.rels':
        '<rels><Relationship Id="a" Target="slides/slide1.xml"/><Relationship Id="b" Target="slides/slide2.xml"/></rels>',
      'ppt/slides/slide1.xml': '<p><t>last</t></p>',
      'ppt/slides/slide2.xml': '<p><t>first</t></p>',
    }),
    'pptx',
    signal,
  )
  expect(pptx[0]).toContain('first')
  expect(pptx[1]).toContain('last')
})
test('rejects unsafe ZIP names, XML entities, forged lengths and excessive compression', async () => {
  for (const name of ['../x', '/x', 'C:/x', 'a\\b'])
    await expect(officeParts(archive({ [name]: 'x' }))).rejects.toThrow()
  for (const xml of ['<!DOCTYPE doc><doc/>', '<!ENTITY a "x">', 'A'.repeat(100000)])
    await expect(officeParts(archive({ 'word/document.xml': xml }))).rejects.toThrow()
  const bytes = archive({ 'word/document.xml': '<doc>longer than one byte</doc>' })
  const view = new DataView(bytes.buffer)
  const central = view.getUint32(bytes.length - 6, true)
  view.setUint32(central + 24, 1, true)
  await expect(officeParts(bytes)).rejects.toThrow()
})

test('reads a BIFF8 numeric cell from a synthetic OLE workbook and rejects a cyclic chain', async () => {
  const bytes = new Uint8Array(11 * 512)
  const file = new DataView(bytes.buffer)
  const word = (n: number, value: number) => file.setUint16(n, value, true)
  const dword = (n: number, value: number) => file.setUint32(n, value, true)
  file.setBigUint64(0, 0xd0cf11e0a1b11ae1n)
  word(30, 9)
  word(32, 6)
  dword(44, 1)
  dword(48, 1)
  dword(76, 0)
  dword(516, 0xfffffffe)
  for (let sector = 2; sector < 10; sector++) dword(512 + sector * 4, sector === 9 ? 0xfffffffe : sector + 1)
  const dir = 1024 + 128
  Array.from('Workbook').forEach((ch, i) => word(dir + i * 2, ch.charCodeAt(0)))
  bytes[dir + 66] = 2
  dword(dir + 116, 2)
  dword(dir + 120, 4096)
  const book = 1536
  word(book, 0x85)
  word(book + 2, 9)
  dword(book + 4, 13)
  bytes[book + 10] = 1
  bytes[book + 12] = 65
  word(book + 13, 0x809)
  word(book + 17, 0x203)
  word(book + 19, 14)
  file.setFloat64(book + 27, 42, true)
  expect((await sheets(bytes, 'book.xls', signal))[0]?.rows).toEqual([['42']])
  dword(520, 2)
  await expect(sheets(bytes, 'book.xls', signal)).rejects.toThrow()
})
