import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { business } from '@aero-group/contracts';
import { Decimal } from 'decimal.js';
const require = createRequire(import.meta.url);
export const pdfMoney = (value: unknown) => {
  const [whole, fraction] = new Decimal(String(value ?? '0')).toFixed(2).split('.');
  return 'PKR ' + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + fraction;
};
export const pdfDate = (value: unknown, time = false) =>
  value
    ? new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Karachi',
        dateStyle: 'medium',
        ...(time ? { timeStyle: 'short' as const } : {}),
      }).format(new Date(String(value)))
    : 'Not recorded';
export interface ReceiptDocument {
  id: number;
  sale_id: number;
  customer: string;
  shop_no: string;
  floor: string;
  amount: string;
  received_on: string;
  mode: string;
  reference: string | null;
  purpose: string;
  status: string;
  principal: string;
  fees: string;
  advance: string;
  entered_by: string | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  legacy_company: boolean;
  legacy_identity?: boolean;
  public_note?: string;
  terms_reference?: string;
  father_husband_name?: string;
  dimensions?: string;
  area_sqft?: string;
  instrument_details?: {
    bank?: string;
    branch?: string;
    instrument_date?: string;
    on_account_of?: string;
    not_applicable?: string[];
  };
}
export function amountInWords(value: string): string {
  const small = [
    'zero',
    'one',
    'two',
    'three',
    'four',
    'five',
    'six',
    'seven',
    'eight',
    'nine',
    'ten',
    'eleven',
    'twelve',
    'thirteen',
    'fourteen',
    'fifteen',
    'sixteen',
    'seventeen',
    'eighteen',
    'nineteen',
  ];
  const tens = [
    '',
    '',
    'twenty',
    'thirty',
    'forty',
    'fifty',
    'sixty',
    'seventy',
    'eighty',
    'ninety',
  ];
  const words = (n: number): string =>
    n < 20
      ? small[n]
      : n < 100
        ? tens[Math.floor(n / 10)] + (n % 10 ? ' ' + small[n % 10] : '')
        : small[Math.floor(n / 100)] + ' hundred' + (n % 100 ? ' ' + words(n % 100) : '');
  const [whole, fraction] = new Decimal(value).toFixed(2).split('.');
  let n = BigInt(whole);
  const parts: string[] = [];
  for (const [unit, scale] of [
    ['trillion', 1000000000000n],
    ['billion', 1000000000n],
    ['million', 1000000n],
    ['thousand', 1000n],
  ] as const) {
    if (n >= scale) {
      parts.push(words(Number(n / scale)) + ' ' + unit);
      n %= scale;
    }
  }
  if (n || !parts.length) parts.push(words(Number(n)));
  const text =
    parts.join(' ') +
    (whole === '1' ? ' rupee' : ' rupees') +
    (Number(fraction) ? ' and ' + words(Number(fraction)) + ' paisa' : '') +
    ' only';
  return text[0].toUpperCase() + text.slice(1);
}
export function renderReceipt(r: ReceiptDocument, companyInput?: Record<string, unknown>) {
  const company = { ...business, ...companyInput },
    valid = r.status === 'CONFIRMED',
    pending = r.status === 'PENDING CONFIRMATION';
  const title = valid
    ? 'Payment receipt'
    : pending
      ? 'Pending confirmation acknowledgment'
      : 'INVALIDATED PAYMENT — ' + r.status;
  const doc = new PDFDocument({
    size: 'A4',
    margin: 36,
    bufferPages: true,
    info: { Title: `${title} #${r.id}`, Author: 'Aero Group' },
  });
  doc.registerFont('Inter', require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff'));
  doc.registerFont('Bold', require.resolve('@fontsource/inter/files/inter-latin-600-normal.woff'));
  const width = 523;
  let continuation = false;
  function header() {
    doc.rect(0, 0, 595, 6).fill('#005288');
    doc.rect(0, 6, 595, 2).fill('#C5AA02');
    doc.image(
      fileURLToPath(new URL('../../../../web/public/brand/logo.png', import.meta.url)),
      36,
      18,
      { fit: [37, 39] },
    );
    doc.font('Bold').fontSize(17).fillColor('#005288').text('Aero Group', 84, 18, { width: 475 });
    doc
      .font('Inter')
      .fontSize(6.5)
      .fillColor('#334155')
      .text(
        `${company.organization}\n${company.address}\n${company.email} | ${company.phone} | ${company.mobile}`,
        84,
        39,
        { width: 475 },
      );
    doc
      .font('Bold')
      .fontSize(12)
      .fillColor(valid ? '#005288' : pending ? '#854d0e' : '#991b1b')
      .text(title + (continuation ? ' — continuation' : ''), 36, 78, { width });
    doc
      .font('Inter')
      .fontSize(8)
      .fillColor('#334155')
      .text(`Receipt No. ${r.id} | Date: ${pdfDate(r.received_on)} | Sale #${r.sale_id}`, 36, 99, {
        width,
      });
    doc.y = 117;
    doc.page.margins.top = 117;
  }
  header();
  doc.on('pageAdded', () => {
    continuation = true;
    header();
  });
  const line = (label: string, value: unknown) => {
    if (doc.y + 30 > doc.page.height - 65) doc.addPage();
    doc
      .font('Inter')
      .fontSize(8.5)
      .fillColor('#0f172a')
      .text(label + ': ' + String(value ?? ''), 36, doc.y, { width, lineGap: 2 });
    const y = doc.y + 3;
    doc.moveTo(36, y).lineTo(559, y).strokeColor('#cbd5e1').lineWidth(0.5).stroke();
    doc.y = y + 6;
  };
  line('Received with thanks from Mr./Mrs./Miss', r.customer);
  line('S/o W/o D/o', r.father_husband_name);
  line('The sum of Rupees', amountInWords(r.amount).replace(/ rupees?\b/, ''));
  const details = r.instrument_details || {},
    detail = (key: 'bank' | 'branch' | 'instrument_date') =>
      details.not_applicable?.includes(key)
        ? 'N/A'
        : key === 'instrument_date' && details[key]
          ? pdfDate(details[key])
          : details[key] || '';
  line(
    'By',
    `${r.mode === 'mom' ? 'MoM' : r.mode === 'bank' ? 'Bank transfer' : r.mode === 'cash' ? 'Cash' : 'Cheque'}${r.reference ? ' | Reference: ' + r.reference : ''}${r.mode !== 'cash' ? ' | Instrument dated: ' + detail('instrument_date') : ''}`,
  );
  if (r.mode !== 'cash') line('Drawn on Bank / Branch', `${detail('bank')} / ${detail('branch')}`);
  line(
    'On account of',
    details.on_account_of ||
      (r.purpose === 'booking'
        ? 'Booking'
        : r.purpose === 'extra'
          ? 'Extra payment'
          : 'Installment payment'),
  );
  line(
    'Shop/Office No. / Size / Area / Floor',
    `${r.shop_no} / ${r.dimensions || ''} / ${r.area_sqft || ''} sq ft / ${r.floor}`,
  );
  const y = doc.y;
  doc.font('Bold').fontSize(15).fillColor('#005288').text(pdfMoney(r.amount), 36, y, { width });
  doc.y = y + 25;
  doc
    .font('Inter')
    .fontSize(7)
    .fillColor(valid ? '#334155' : '#991b1b')
    .text(
      valid
        ? `Principal ${pdfMoney(r.principal)} | Fees ${pdfMoney(r.fees)} | Unallocated advance ${pdfMoney(r.advance)}`
        : pending
          ? 'Funds have not been confirmed or applied. This is not a confirmed payment receipt.'
          : 'This payment is invalidated. This document is not a valid receipt of funds.',
      36,
      doc.y,
      { width },
    );
  doc.y += 7;
  if (r.public_note) line('Payment note', r.public_note);
  if (r.mode === 'cheque' || r.mode === 'mom') {
    doc
      .fontSize(7)
      .text('(Receipt valid subject to realization of instrument)', 36, doc.y, { width });
    doc.y += 7;
  }
  if (doc.y + 55 > doc.page.height - 60) doc.addPage();
  const signature = doc.y + 25;
  doc
    .moveTo(36, signature)
    .lineTo(242, signature)
    .moveTo(352, signature)
    .lineTo(559, signature)
    .strokeColor('#64748b')
    .stroke();
  doc
    .font('Inter')
    .fontSize(7)
    .fillColor('#334155')
    .text('Customer signature', 36, signature + 5, { width: 205 })
    .text('Authorized signature', 352, signature + 5, { width: 207 });
  doc.y = signature + 20;
  doc
    .fontSize(6.5)
    .text(
      `Recorded by: ${r.entered_by || ''}${r.confirmed_at ? ' | Confirmed by: ' + (r.confirmed_by || '') + ' on ' + pdfDate(r.confirmed_at, true) : ''}`,
      36,
      doc.y,
      { width },
    );
  if (r.legacy_company || r.legacy_identity)
    doc
      .fontSize(6)
      .text(
        [
          r.legacy_company
            ? 'Legacy receipt: original letterhead details were not recorded; current company details are shown.'
            : '',
          r.legacy_identity
            ? 'Historical receipt: current customer/property details are used where originals were not recorded; unavailable particulars are blank.'
            : '',
        ]
          .filter(Boolean)
          .join(' '),
        36,
        doc.y + 4,
        { width },
      );
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    doc
      .font('Inter')
      .fontSize(7)
      .text(`Receipt #${r.id} | ${r.status} | Page ${i + 1} of ${pages.count}`, 36, 810, {
        width,
        align: 'center',
        lineBreak: false,
      });
  }
  return doc;
}
