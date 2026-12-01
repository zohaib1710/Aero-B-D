import { mkdir, writeFile } from 'node:fs/promises';
import { renderReport } from '../apps/api/dist/modules/documents/render.js';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
await mkdir('artifacts', { recursive: true });
const receipt = {
  id: 123,
  sale_id: 42,
  customer: 'Sample Customer - demonstration only',
  shop_no: 'G-03',
  floor: 'Ground',
  amount: '450000.00',
  received_on: '2026-12-01',
  mode: 'bank',
  reference: 'SAMPLE-BANK-123',
  purpose: 'booking',
  status: 'CONFIRMED',
  principal: '445000.00',
  fees: '5000.00',
  advance: '0.00',
  entered_by: 'Sample Accounts Officer',
  confirmed_by: 'Sample Manager',
  confirmed_at: '2026-12-01T05:00:00Z',
  legacy_company: false,
};
async function save(name, report) {
  const doc = renderReport(report),
    chunks = [];
  const done = new Promise((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', resolve);
    doc.on('error', reject);
  });
  doc.end();
  await done;
  const bytes = Buffer.concat(chunks);
  await writeFile('artifacts/' + name + '.pdf', bytes);
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
  for (const n of new Set([1, pdf.numPages])) {
    const page = await pdf.getPage(n),
      viewport = page.getViewport({ scale: 1.5 }),
      canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
    await writeFile(
      'artifacts/' + name + (n === 1 ? '' : '-last') + '.png',
      canvas.toBuffer('image/png'),
    );
  }
  console.log(name + ': ' + pdf.numPages + ' page(s)');
  await pdf.cleanup();
}
await save('aero-group-receipt-sample', {
  title: 'Payment receipt',
  scope: 'Demonstration only',
  columns: [],
  rows: [],
  receipt,
});
await save('aero-group-pending-receipt-sample', {
  title: 'Pending confirmation acknowledgment',
  scope: 'Demonstration only',
  columns: [],
  rows: [],
  receipt: { ...receipt, status: 'PENDING CONFIRMATION', confirmed_at: null, confirmed_by: null },
});
await save('aero-group-schedule-sample', {
  title: 'Payment schedule',
  identity: 'Sample Customer - Sale #42 - Shop G-03 - Version 2',
  scope: 'Demonstration only. Current payment position; cancelled sales excluded.',
  columns: [
    { key: 'payment', label: 'Payment' },
    { key: 'due_date', label: 'Due date' },
    { key: 'amount', label: 'Scheduled principal', money: true },
    { key: 'paid_amount', label: 'Confirmed principal paid', money: true },
    { key: 'unpaid', label: 'Principal remaining', money: true },
    { key: 'status', label: 'Status' },
    { key: 'fee_due', label: 'Outstanding fees', money: true },
  ],
  summary: [
    'Principal scheduled: PKR 4,500,000.00 - Principal paid: PKR 450,000.00',
    'Principal remaining: PKR 4,050,000.00 - Outstanding fees: PKR 0.00',
  ],
  rows: Array.from({ length: 25 }, (_, n) => ({
    payment: n === 0 ? 'Booking' : 'Payment ' + n + (n % 3 === 0 ? ' - Quarterly' : ' - Monthly'),
    due_date:
      n === 0
        ? '1 Dec 2026'
        : new Intl.DateTimeFormat('en-GB', {
            dateStyle: 'medium',
            timeZone: 'Asia/Karachi',
          }).format(new Date(Date.UTC(2026, 11 + n, 1))),
    amount: n === 0 ? '450000.00' : n % 3 === 0 ? '253125.00' : '126562.50',
    paid_amount: n === 0 ? '450000.00' : '0.00',
    unpaid: n === 0 ? '0.00' : n % 3 === 0 ? '253125.00' : '126562.50',
    status: n === 0 ? 'complete' : 'pending',
    fee_due: '0.00',
  })),
  notes: [
    'Paid amounts include confirmed principal only. Fees and unallocated advances are separate.',
  ],
});
console.log('Created receipt, acknowledgment and schedule samples using fictional data only.');
