import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { renderReport } from '../apps/api/dist/modules/documents/render.js';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
await mkdir('artifacts', { recursive: true });
const receipt = {
  id: 123,
  sale_id: 42,
  customer: 'Sample Customer - demonstration only',
  father_husband_name: 'Fictional Parent',
  dimensions: '15 x 20',
  area_sqft: '300',
  instrument_details: {
    bank: 'Demonstration Bank',
    branch: 'Karachi',
    instrument_date: '2026-12-01',
    on_account_of: 'Booking',
    not_applicable: [],
  },
  shop_no: 'G-03',
  floor: 'Ground',
  amount: '405000.00',
  received_on: '2026-12-01',
  mode: 'bank',
  reference: 'SAMPLE-BANK-123',
  purpose: 'booking',
  status: 'CONFIRMED',
  principal: '405000.00',
  fees: '0.00',
  advance: '0.00',
  entered_by: 'Sample Accounts Officer',
  confirmed_by: 'Sample Manager',
  confirmed_at: '2026-12-01T05:00:00Z',
  legacy_company: false,
  public_note: 'Customer copy. Booking paid at the Karachi office.',
  terms_reference: 'Sale document #12 - Terms version #2',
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
  for (const n of new Set(
    name.includes('application-packet')
      ? Array.from({ length: pdf.numPages }, (_, i) => i + 1)
      : [1, pdf.numPages],
  )) {
    const page = await pdf.getPage(n),
      viewport = page.getViewport({ scale: 1.5 }),
      canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
    await writeFile(
      'artifacts/' + name + (n === 1 ? '' : '-page-' + n) + '.png',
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

await save('aero-group-sale-document-draft', {
  title: 'DRAFT - Sale / booking document',
  customerDocument: true,
  identity: 'Demonstration only - Sale #42 - Unissued draft - Schedule version 1',
  scope: '',
  columns: [
    { key: 'payment', label: 'Payment' },
    { key: 'due_date', label: 'Due date' },
    { key: 'amount', label: 'Principal', money: true },
    { key: 'paid_amount', label: 'Paid', money: true },
  ],
  summary: [
    'Sample Customer - demonstration only',
    'Shop G-03 - Ground - Area 300 sq ft',
    'Original property price: PKR 4,500,000.00',
    'Percentage discount: 10.5% - Additional discount: PKR 25,000.00',
    'Corner premium: PKR 450,000.00 - Final price: PKR 4,452,500.00',
  ],
  rows: [
    { payment: 'Booking', due_date: '1 Dec 2026', amount: '445250', paid_amount: '445250' },
    {
      payment: 'Start of work',
      due_date: 'Awaiting work start',
      amount: '356200',
      paid_amount: '0',
    },
    ...Array.from({ length: 40 }, (_, i) => ({
      payment: 'Payment ' + (i + 1),
      due_date: '10 Jan 2027',
      amount: '91276.25',
      paid_amount: '0',
    })),
  ],
  notes: ['Customer-facing sale note: Please retain your receipt and schedule.'],
  sections: [
    {
      title: 'Terms and conditions',
      body: await readFile('docs/TERMS-AND-CONDITIONS.txt', 'utf8'),
    },
  ],
});

await save('aero-group-application-packet-sample', {
  title: 'Application packet',
  scope: '',
  columns: [],
  rows: [],
  packet: {
    id: 12,
    version: 1,
    snapshot: {
      template_version: 2,
      generated_at: new Date().toISOString(),
      sale: {
        id: 42,
        revision: 1,
        sold_on: '2026-12-01',
        application: { place: 'Karachi' },
        list_price: '4500000',
        original_property_price: '4500000',
        discount_pct: '10',
        additional_discount_amount: '0',
        corner_premium_pct: '0',
        corner_premium_amount: '0',
        road_facing_direction: 'premium',
        road_facing_pct: '0',
        road_facing_amount: '0',
        pricing_rate: '15000',
        net_price: '4050000',
        staged_plan: { booking_amount: '405000' },
      },
      customer: {
        id: 123,
        name: 'Fictional Applicant',
        customer_type: 'Individual',
        cnic: '42101-1234567-1',
        phone: '03001234567',
        application_details: {
          father_husband_name: 'Fictional Parent',
          residential_address: 'Demonstration address, Karachi',
          nationality: 'Pakistani',
          postal_same_as_residential: true,
          not_applicable: [
            'email',
            'office_phone',
            'residential_phone',
            'overseas_country',
            'overseas_city',
            'overseas_postal_code',
            'overseas_address',
            'nominee_name',
            'nominee_cnic',
            'nominee_relationship',
            'occupation',
            'company_name',
            'designation',
          ],
        },
      },
      shop: { shop_no: 'G-03', dimensions: '15 x 20', area_sqft: '300' },
      floor: 'Ground',
      terms: {
        id: 2,
        published: true,
        body: await readFile('docs/TERMS-AND-CONDITIONS.txt', 'utf8'),
        notes: await readFile('docs/PAYMENT-SCHEDULE-NOTES.txt', 'utf8'),
      },
      schedule: [
        {
          seq: 0,
          kind: 'booking',
          due_date: '2026-12-01',
          amount: '405000',
          paid_amount: '405000',
          unpaid: '0',
          fee_due: '0',
        },
        ...Array.from({ length: 30 }, (_, i) => ({
          seq: i + 1,
          kind: 'monthly',
          due_date: new Date(Date.UTC(2027, 0 + i, 10)).toISOString().slice(0, 10),
          amount: '121500',
          paid_amount: '0',
          unpaid: '121500',
          fee_due: '0',
        })),
      ],
    },
  },
});
