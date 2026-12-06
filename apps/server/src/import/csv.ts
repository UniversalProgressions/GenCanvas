/**
 * A small CSV reader for the tag archive: four columns, a quoted alias list, no header.
 *
 * The alias column is why this is not `split(',')`: it is one quoted field whose contents contain
 * commas. The callback keeps the 8.6 MB file from becoming an array of 350k arrays.
 */
export type CsvRow = readonly string[]

export function parseCsv(text: string, onRow: (row: CsvRow) => void): void {
  let field = ''
  let row: string[] = []
  let quoted = false
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index] as string
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"'
          index += 1
        } else {
          quoted = false
        }
      } else {
        field += character
      }
      continue
    }

    if (character === '"') {
      quoted = true
    } else if (character === ',') {
      row.push(field)
      field = ''
    } else if (character === '\n') {
      row.push(field.replace(/\r$/, ''))
      if (row.length > 1 || (row[0] ?? '').length > 0) onRow(row)
      row = []
      field = ''
    } else {
      field += character
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.replace(/\r$/, ''))
    if (row.length > 1 || (row[0] ?? '').length > 0) onRow(row)
  }
}
