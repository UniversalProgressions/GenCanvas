export interface TextLayoutOptions {
    maxWidth: number
    /** Extra space between glyphs, in panel pixels. */
    letterSpacing?: number
    /** Raw text width from the target canvas context (without CSS letter-spacing). */
    measure: (value: string) => number
}

/** Punctuation that may not start a line (CJK kinsoku). */
const START_FORBIDDEN = new Set([
    ...'、。，．！？：；）〕］｝〉》」』】〙〗〟’”｠»…‥ー〜～,.;:!?)]}',
])

/** Punctuation that may not end a line (CJK kinsoku). */
const END_FORBIDDEN = new Set([...'（〔［｛〈《「『【〘〖〝‘“｟«([{'])

function graphemeCount(value: string): number {
    return [...value].length
}

function widthOf(
    value: string,
    options: Pick<TextLayoutOptions, 'letterSpacing' | 'measure'>,
): number {
    if (value.length === 0) return 0
    const spacing = options.letterSpacing ?? 0
    return options.measure(value) + spacing * Math.max(0, graphemeCount(value) - 1)
}

function isStartForbidden(value: string): boolean {
    const first = [...value][0]
    return first !== undefined && START_FORBIDDEN.has(first)
}

function isEndForbidden(value: string): boolean {
    const chars = [...value]
    const last = chars[chars.length - 1]
    return last !== undefined && END_FORBIDDEN.has(last)
}

function tokenize(paragraph: string): string[] {
    const tokens: string[] = []
    for (const match of paragraph.matchAll(/[A-Za-z0-9_@#&'’\-]+|[ \t]+|[^\s]/gu)) {
        tokens.push(match[0])
    }
    return tokens
}

/** Split an unbreakable token that is wider than a whole line into line-sized chunks. */
function splitLongToken(
    token: string,
    options: TextLayoutOptions,
): string[] {
    const chars = [...token]
    const chunks: string[] = []
    let current = ''
    for (const char of chars) {
        const candidate = current + char
        if (current.length > 0 && widthOf(candidate, options) > options.maxWidth) {
            chunks.push(current)
            current = char
        } else {
            current = candidate
        }
    }
    if (current.length > 0) chunks.push(current)
    return chunks.length > 0 ? chunks : [token]
}

/**
 * Wrap text with word awareness for Latin and kinsoku rules for CJK.
 *
 * Latin/digit runs stay together unless one run is wider than the whole line. CJK glyphs may break
 * between any two characters except across the forbidden opening/closing punctuation pairs. A
 * closing mark that would start a line hangs on the previous line; an opening mark that would end a
 * line moves down with the next glyph. Explicit newlines and blank paragraphs are preserved.
 */
export function wrapTextLines(text: string, options: TextLayoutOptions): string[] {
    const maxWidth = Math.max(1, options.maxWidth)
    const normalized = { ...options, maxWidth }
    const lines: string[] = []
    const pushLine = (line: string): void => {
        lines.push(line.replace(/[ \t]+$/u, ''))
    }

    for (const paragraph of text.split(/\r?\n/)) {
        if (paragraph.length === 0) {
            lines.push('')
            continue
        }
        const tokens: string[] = []
        for (const token of tokenize(paragraph)) {
            if (/^[ \t]+$/u.test(token) || widthOf(token, normalized) <= maxWidth) {
                tokens.push(token)
            } else {
                tokens.push(...splitLongToken(token, normalized))
            }
        }

        let line = ''
        let lineTokens: string[] = []
        for (const token of tokens) {
            const space = /^[ \t]+$/u.test(token)
            if (line.length === 0 && space) continue
            if (line.length === 0 || widthOf(line + token, normalized) <= maxWidth) {
                line += token
                lineTokens.push(token)
                continue
            }
            if (isStartForbidden(token)) {
                // Hanging punctuation: one extra glyph is preferable to an illegal line start.
                line += token
                lineTokens.push(token)
                pushLine(line)
                line = ''
                lineTokens = []
                continue
            }
            // An opening punctuation must not be left at the end of a line. Carry it (and any
            // following opening marks) down so the next line starts with it.
            const carry: string[] = []
            while (line.length > 0 && isEndForbidden(line.trimEnd())) {
                while (lineTokens.length > 0 && /^[ \t]+$/u.test(lineTokens[lineTokens.length - 1]!)) {
                    lineTokens.pop()
                }
                const moved = lineTokens.pop()
                if (moved === undefined) {
                    line = ''
                    break
                }
                carry.unshift(moved)
                line = lineTokens.join('')
            }
            if (line.length > 0) pushLine(line)
            line = carry.join('')
            lineTokens = carry
            if (space) continue
            line += token
            lineTokens.push(token)
        }
        if (line.length > 0) pushLine(line)
        else if (tokens.length > 0 && tokens.every((token) => /^[ \t]+$/u.test(token))) lines.push('')
    }
    return lines
}
