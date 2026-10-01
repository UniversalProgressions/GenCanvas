import type { MetadataSegmentSource, RawMetadata } from '@enslo/sd-metadata';

/**
 * One readable piece of the metadata as it was embedded in the file.
 *
 * The library's own `formatRaw` concatenates every entry into a single string,
 * which is unusable for ComfyUI: its `prompt`/`workflow` chunks are minified
 * JSON that end up as one enormous line.
 */
export interface RawEntry {
  /** PNG chunk keyword, or the Exif/XMP location the text came from. */
  label: string;
  /** The text, pretty-printed when it parses as JSON. */
  text: string;
}

const SEGMENT_LABELS: Record<MetadataSegmentSource['type'], string> = {
  exifUserComment: 'Exif UserComment',
  exifImageDescription: 'Exif ImageDescription',
  exifMake: 'Exif Make',
  exifModel: 'Exif Model',
  jpegCom: 'JPEG COM',
  xmpPacket: 'XMP',
};

export function rawEntries(raw: RawMetadata): RawEntry[] {
  if (raw.format === 'png') {
    return raw.chunks.map((chunk) => ({
      label: chunk.keyword,
      text: prettyJson(chunk.text),
    }));
  }
  return raw.segments.map((segment) => ({
    label: SEGMENT_LABELS[segment.source.type] ?? segment.source.type,
    text: prettyJson(segment.data),
  }));
}

function prettyJson(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return text;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    // Not actually JSON — show it exactly as it was stored.
    return text;
  }
}
