/**
 * Recognises an uploaded image by its CONTENT (magic bytes), never by its name or the type the browser claims,
 * and reads its width and height from the header (07 §8, ADR-0015 §6). Small own parser: no image library.
 *
 * Only PNG, JPEG and WebP are accepted. SVG (can carry scripts), GIF, HEIC, PDF, HTML, ... → null.
 */

export type ImageKind = 'png' | 'jpg' | 'webp';

export interface ImageInfo {
  kind: ImageKind;
  contentType: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** JPEG "start of frame" markers that carry the image size (not DHT C4, JPG C8, DAC CC). */
const JPEG_SOF = new Set([
  0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf,
]);

function ascii(buffer: Buffer, start: number, length: number): string {
  return buffer.toString('latin1', start, start + length);
}

function png(buffer: Buffer): ImageInfo | null {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  // The first chunk must be IHDR: length (4) + "IHDR" (4) + width (4) + height (4).
  if (ascii(buffer, 12, 4) !== 'IHDR') return null;
  return {
    kind: 'png',
    contentType: 'image/png',
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  };
}

function jpeg(buffer: Buffer): ImageInfo | null {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff)
    return null;
  let offset = 2;
  while (offset + 3 < buffer.length) {
    if (buffer[offset] !== 0xff) return null; // not a marker: broken file
    const marker = buffer[offset + 1]!;
    if (marker === 0xff) {
      offset += 1; // fill byte
      continue;
    }
    // Markers without a length field.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      offset += 2;
      continue;
    }
    if (marker === 0xd9 || marker === 0xda) return null; // end of image / start of scan before any size
    const length = buffer.readUInt16BE(offset + 2);
    if (length < 2) return null;
    if (JPEG_SOF.has(marker)) {
      if (offset + 9 > buffer.length) return null;
      return {
        kind: 'jpg',
        contentType: 'image/jpeg',
        height: buffer.readUInt16BE(offset + 5),
        width: buffer.readUInt16BE(offset + 7),
      };
    }
    offset += 2 + length;
  }
  return null;
}

function webp(buffer: Buffer): ImageInfo | null {
  if (buffer.length < 30 || ascii(buffer, 0, 4) !== 'RIFF' || ascii(buffer, 8, 4) !== 'WEBP')
    return null;
  const chunk = ascii(buffer, 12, 4);
  const result = (width: number, height: number): ImageInfo => ({
    kind: 'webp',
    contentType: 'image/webp',
    width,
    height,
  });
  if (chunk === 'VP8 ') {
    // Lossy: frame tag (3 bytes) then the start code 9D 01 2A, then 14-bit width and height.
    if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) return null;
    return result(buffer.readUInt16LE(26) & 0x3fff, buffer.readUInt16LE(28) & 0x3fff);
  }
  if (chunk === 'VP8L') {
    // Lossless: signature 0x2F, then (width - 1) and (height - 1) as 14-bit values.
    if (buffer[20] !== 0x2f) return null;
    const bits = buffer.readUInt32LE(21);
    return result((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
  }
  if (chunk === 'VP8X') {
    // Extended: canvas (width - 1) and (height - 1) as 24-bit little-endian values.
    return result(buffer.readUIntLE(24, 3) + 1, buffer.readUIntLE(27, 3) + 1);
  }
  return null;
}

/** The image type and size, or null if the content is not a readable PNG, JPEG or WebP image. */
export function readImageInfo(buffer: Buffer): ImageInfo | null {
  const info = png(buffer) ?? jpeg(buffer) ?? webp(buffer);
  if (!info || info.width < 1 || info.height < 1) return null;
  return info;
}
