import sharp from 'sharp';

/** Trim and letterbox to exact card size (portrait Valentine card). */
export async function fitCard(input: Buffer, width: number, height: number) {
  return sharp(input)
    .trim({ background: '#ffffff', threshold: 12 })
    .extend({ top: 24, bottom: 24, left: 24, right: 24, background: '#ffffff' })
    .resize(width, height, { fit: 'contain', background: '#ffffff' })
    .png({ compressionLevel: 9 })
    .toBuffer();
}