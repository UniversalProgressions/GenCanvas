export type VerticalPunctuationKind = 'opening' | 'closing' | 'middle' | 'none'

const CLOSING = new Set('。、，．！？：；）〕］｝〉》」』】…—')
const OPENING = new Set('（〔［｛〈《「『【')
const MIDDLE = new Set('…—')

export function verticalPunctuationKind(char: string): VerticalPunctuationKind {
    if (CLOSING.has(char)) return 'closing'
    if (OPENING.has(char)) return 'opening'
    if (MIDDLE.has(char)) return 'middle'
    return 'none'
}

export interface VerticalGlyph {
    char: string
    /** Zero-based column, right to left. */
    column: number
    /** Zero-based row inside the column. */
    row: number
    /** Cell offsets in em; the renderer multiplies these by the font size. */
    dx: number
    dy: number
}

function punctuationOffset(char: string): { dx: number; dy: number } {
    const kind = verticalPunctuationKind(char)
    if (kind === 'closing') return { dx: 0.22, dy: -0.18 }
    if (kind === 'opening') return { dx: -0.18, dy: 0.18 }
    return { dx: 0, dy: 0 }
}

/**
 * Lay out vertical CJK text as columns of glyphs.
 *
 * A closing punctuation mark that would start a new column hangs on the previous column instead;
 * an opening punctuation mark at the last cell of a column is carried to the next column. The
 * returned offsets place closing marks at the upper-right and opening marks at the lower-left of
 * their cells, the usual upright CJK convention.
 */
export function layoutVerticalText(text: string, perColumn: number): VerticalGlyph[] {
    const capacity = Math.max(1, Math.floor(perColumn))
    const chars = [...text.replaceAll('\n', '')]
    const columns: string[][] = []
    let current: string[] = []
    const commit = (): void => {
        if (current.length > 0) columns.push(current)
    }

    for (let index = 0; index < chars.length; index += 1) {
        const char = chars[index]!
        if (current.length === 0) {
            current.push(char)
            continue
        }
        if (current.length >= capacity) {
            if (verticalPunctuationKind(char) === 'closing') {
                // Hang the mark below the previous column instead of starting a new one.
                current.push(char)
                continue
            }
            commit()
            current = [char]
            continue
        }
        if (
            current.length === capacity - 1 &&
            verticalPunctuationKind(char) === 'opening' &&
            index + 1 < chars.length
        ) {
            commit()
            current = [char]
            continue
        }
        current.push(char)
    }
    commit()

    return columns.flatMap((glyphs, column) =>
        glyphs.map((char, row) => ({
            char,
            column,
            row,
            ...punctuationOffset(char),
        })),
    )
}
