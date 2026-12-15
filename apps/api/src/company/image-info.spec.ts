import { testImage } from '../../test/helpers/test-images';
import { readImageInfo } from './image-info';

describe('readImageInfo (logo upload content check, 07 §8)', () => {
  it.each([
    ['png', 120, 80, 'image/png'],
    ['jpg', 640, 480, 'image/jpeg'],
    ['webp-lossy', 300, 200, 'image/webp'],
    ['webp-lossless', 5, 7, 'image/webp'],
    ['webp-extended', 4000, 3000, 'image/webp'],
  ] as const)('reads %s headers: %ix%i', (kind, width, height, contentType) => {
    const info = readImageInfo(testImage(kind, width, height));
    expect(info).toEqual(expect.objectContaining({ width, height, contentType }));
  });

  it('refuses SVG, HTML, GIF, PDF and empty files whatever their name', () => {
    for (const content of [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<!doctype html><html><script>alert(1)</script></html>',
      'GIF89a\u0001\u0000\u0001\u0000',
      '%PDF-1.7',
      '',
    ]) {
      expect(readImageInfo(Buffer.from(content, 'latin1'))).toBeNull();
    }
  });

  it('refuses a file that only starts like an image', () => {
    const png = testImage('png', 10, 10);
    expect(readImageInfo(png.subarray(0, 12))).toBeNull(); // cut before the size
    const brokenPng = Buffer.from(png);
    brokenPng.write('XXXX', 12, 'latin1'); // first chunk is not IHDR
    expect(readImageInfo(brokenPng)).toBeNull();
    expect(readImageInfo(Buffer.from([0xff, 0xd8, 0xff, 0xd9]))).toBeNull(); // JPEG with no frame
    expect(readImageInfo(testImage('png', 0, 10))).toBeNull(); // zero width
  });
});
