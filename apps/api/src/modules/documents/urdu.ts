import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { openSync, type Font } from 'fontkit';
import type PDFKit from 'pdfkit';
const require = createRequire(import.meta.url);
const bidi = require('bidi-js')();
const fontPath = fileURLToPath(
  new URL('../../../../web/public/fonts/NotoNastaliqUrdu.ttf', import.meta.url),
);
// Fontkit 3 is ESM-only. Keep this as a native import for the Vercel Node runtime.
const font = openSync(fontPath) as Font;
export const urduCondition =
  'ڈسکاؤنٹ صرف اسی صورت میں قابل قبول ہوگا جب گاہک مقررہ شیڈول کے مطابق ادائیگی کرے گا۔ بصورت دیگر ڈسکاؤنٹ منسوخ کر دیا جائے گا۔';
// Keep logical Unicode intact for shaping. Reversing characters breaks Nastaliq joining.
// PDFKit's default word cache shapes words separately in logical order; features forces
// whole-line Fontkit layout, which shapes and positions the RTL run as a unit.
export function urduLines(text: string, width: number, size = 12): string[] {
  const embedding = bidi.getEmbeddingLevels(text, 'rtl');
  const mirrors = bidi.getMirroredCharactersMap(text, embedding);
  const logical = Array.from(text)
    .map((c, i) => mirrors.get(i) || c)
    .join('');
  const lines: string[] = [];
  let line = '';
  for (const word of logical.split(/\s+/)) {
    const candidate = line ? line + ' ' + word : word;
    const run = font.layout(candidate, undefined, 'arab', 'URD', 'rtl');
    if (line && (run.advanceWidth / font.unitsPerEm) * size > width) {
      lines.push(line);
      line = word;
    } else line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}
export function renderUrdu(
  doc: PDFKit.PDFDocument,
  text: string,
  x: number,
  y: number,
  width: number,
) {
  doc.registerFont('Nastaliq', fontPath);
  const lines = urduLines(text, width);
  for (const [index, line] of lines.entries()) {
    doc.markContent('Span', { actual: line });
    doc
      .font('Nastaliq')
      .fontSize(12)
      .fillColor('#0f172a')
      .text(line, x, y + index * 32, {
        width,
        align: 'right',
        lineBreak: false,
        features: ['rlig', 'liga', 'calt'],
      });
    doc.endMarkedContent();
  }
  doc.y = y + lines.length * 32 + 14;
}
