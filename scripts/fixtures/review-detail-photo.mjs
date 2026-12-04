import { readFileSync } from 'node:fs';

export function readReviewDetailPhoto() {
  const artwork = readFileSync(new URL('../../apps/mobile/store/artwork/review-karaoke.jpg', import.meta.url));
  // Keep the leading JFIF segment and discard the fixture's EXIF and Photoshop metadata.
  const parts = [artwork.subarray(0, 2)];
  let offset = 2;
  while (artwork[offset] === 0xff && artwork[offset + 1] >= 0xe0 && artwork[offset + 1] <= 0xef) {
    const end = offset + 2 + artwork.readUInt16BE(offset + 2);
    if (artwork[offset + 1] === 0xe0) parts.push(artwork.subarray(offset, end));
    offset = end;
  }
  return Buffer.concat([...parts, artwork.subarray(offset)]);
}
