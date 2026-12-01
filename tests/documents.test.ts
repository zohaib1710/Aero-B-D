import { expect, it } from 'vitest';
import { renderReport } from '../apps/api/src/modules/documents/render';
it('renders a multi-page branded PDF with embedded fonts and exact money', async () => {
  const doc = renderReport({
    title: 'Payment schedule',
    identity: 'Sale #123 · Version 2',
    scope: 'Fixture only',
    columns: [
      { key: 'label', label: 'Payment' },
      { key: 'amount', label: 'Amount', money: true },
    ],
    rows: Array.from({ length: 150 }, (_, i) => ({
      label: `Installment ${i + 1}`,
      amount: '123456.78',
    })),
    notes: ['Authorized signature: ____________________'],
  });
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.end();
  const bytes = await result;
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBeGreaterThan(15000);
  const source = bytes.toString('latin1');
  expect(source).toContain('/FontFile2');
  expect((source.match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(1);
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const content = await (await pdf.getPage(p)).getTextContent();
    pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
  }
  expect(pages[0]).toContain('Aero Group');
  expect(pages[0]).toContain('123,456.78');
  expect(pages.at(-1)).toContain('Installment 150');
  expect(pages.every((p) => p.includes('Amount'))).toBe(true);
  await pdf.cleanup();
});
