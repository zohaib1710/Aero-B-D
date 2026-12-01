import { expect, it } from 'vitest';
import { renderReport } from '../apps/api/src/modules/documents/render';
import {
  renderReceipt,
  pdfMoney,
  type ReceiptDocument,
} from '../apps/api/src/modules/documents/receipt';
const receipt: ReceiptDocument = {
  id: 77,
  sale_id: 22,
  customer: 'Customer fixture',
  shop_no: 'G-03',
  floor: 'Ground',
  amount: '123456.78',
  received_on: '2026-12-01',
  mode: 'cash',
  reference: null,
  purpose: 'ordinary',
  status: 'CONFIRMED',
  principal: '120000.00',
  fees: '3000.00',
  advance: '456.78',
  entered_by: 'Accounts fixture',
  confirmed_by: 'Accounts fixture',
  confirmed_at: '2026-12-01T05:00:00Z',
  legacy_company: false,
};
async function receiptPages(data: ReceiptDocument) {
  const doc = renderReceipt(data);
  const chunks: Buffer[] = [];
  const result = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  doc.end();
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(await result), useSystemFonts: false })
    .promise;
  const pages: string[] = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const content = await (await pdf.getPage(p)).getTextContent();
    pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
  }
  await pdf.cleanup();
  return pages;
}
it('prints compact receipt layouts with exact allocation amounts for all payment states and methods', async () => {
  expect(pdfMoney('999999999999.99')).toBe('PKR 999,999,999,999.99');
  for (const mode of ['cash', 'bank', 'cheque', 'mom']) {
    const pages = await receiptPages({
      ...receipt,
      mode,
      reference: mode === 'cash' ? null : 'REFERENCE-123',
    });
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain('Payment receipt');
    expect(pages[0]).toContain('PKR 123,456.78');
    expect(pages[0]).toContain('PKR 120,000.00');
    expect(pages[0]).toContain('PKR 3,000.00');
    expect(pages[0]).toContain('PKR 456.78');
    expect(pages[0]).toContain('Authorized signature');
    expect(pages[0]).not.toContain('Scope:');
    expect(pages[0]).not.toContain('Field');
  }
  for (const status of ['PENDING CONFIRMATION', 'REJECTED', 'REVERSED', 'BOUNCED']) {
    const pages = await receiptPages({ ...receipt, status, mode: 'mom', reference: 'MOM-77' });
    expect(pages).toHaveLength(1);
    expect(pages[0]).toContain(status);
    expect(pages[0]).not.toContain('Payment receipt');
    expect(pages[0]).not.toContain('PAYMENT ALLOCATION');
    if (status === 'PENDING CONFIRMATION')
      expect(pages[0]).toContain('Pending confirmation acknowledgment');
  }
}, 20000);
it('continues long receipt references without clipping and identifies every continuation page', async () => {
  const pages = await receiptPages({
    ...receipt,
    reference: 'Long reference fixture '.repeat(600) + 'END-REFERENCE',
    legacy_company: true,
  });
  expect(pages.length).toBeGreaterThan(1);
  expect(pages.join(' ').replace(/\s+/g, '')).toContain('END-REFERENCE');
  expect(pages.every((p) => p.includes('Receipt #77'))).toBe(true);
  expect(pages.at(-1)).toContain('original letterhead details were not recorded');
}, 20000);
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
