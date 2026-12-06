/**
 * Which files we will even try to read as images.
 *
 * Shared because both sides have to answer it, and with different information: a
 * dropped file also carries a MIME type, while the server walking a directory has only
 * the name.
 */
export const IMAGE_EXTENSION = /\.(png|jpe?g|webp|avif|heic|heif|gif|bmp|tiff?)$/i;

export function isImageFileName(name: string): boolean {
  return IMAGE_EXTENSION.test(name);
}
