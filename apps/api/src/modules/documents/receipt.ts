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
}
export function renderReceipt(receipt: ReceiptDocument, companyInput?: Record<string, unknown>) {
  const company = { ...business, ...companyInput };
  const valid = receipt.status === 'CONFIRMED';
  const pending = receipt.status === 'PENDING CONFIRMATION';
  const title = valid
    ? 'Payment receipt'
    : pending
      ? 'Pending confirmation acknowledgment'
      : 'Payment acknowledgment';
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 155, bottom: 55, left: 42, right: 42 },
    bufferPages: true,
    info: { Title: `${title} #${receipt.id}`, Author: 'Aero Group' },
  });
  doc.registerFont('Inter', require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff'));
  doc.registerFont(
    'InterBold',
    require.resolve('@fontsource/inter/files/inter-latin-600-normal.woff'),
  );
  const width = doc.page.width - 84;
  const header = () => {
    doc.rect(0, 0, doc.page.width, 8).fill('#005288');
    doc.rect(0, 8, doc.page.width, 2).fill('#C5AA02');
    doc.image(
      fileURLToPath(new URL('../../../../web/public/brand/logo.png', import.meta.url)),
      42,
      25,
      { fit: [53, 55] },
    );
    doc
      .font('InterBold')
      .fontSize(19)
      .fillColor('#005288')
      .text('Aero Group', 110, 26, { width: width - 68 });
    doc
      .font('Inter')
      .fontSize(9)
      .fillColor('#334155')
      .text(String(company.organization), 110, 51, { width: width - 68 });
    doc
      .fontSize(7.5)
      .text(
        [company.address, `${company.email} · ${company.phone} · ${company.mobile}`].join('\n'),
        110,
        67,
        { width: width - 68 },
      );
    const divider = Math.max(110, doc.y + 10);
    doc
      .moveTo(42, divider)
      .lineTo(doc.page.width - 42, divider)
      .strokeColor('#C5AA02')
      .stroke();
    doc
      .font('InterBold')
      .fontSize(13)
      .fillColor('#0f172a')
      .text(title, 42, divider + 13, { width });
    doc
      .font('Inter')
      .fontSize(8)
      .fillColor('#475569')
      .text(`Receipt #${receipt.id} · Sale #${receipt.sale_id}`, 42, doc.y + 5, { width });
    doc.y += 17;
    doc.page.margins.top = doc.y;
  };
  header();
  doc.on('pageAdded', header);
  const ensure = (height: number) => {
    if (doc.y + height > doc.page.height - 65) doc.addPage();
  };
  // Customer fields can be unusually long. Split across labelled continuation pages rather than clipping.
  const field = (label: string, raw: unknown) => {
    let value = raw === null || raw === undefined || raw === '' ? 'Not provided' : String(raw);
    let continuation = false;
    while (value.length) {
      ensure(48);
      doc
        .font('InterBold')
        .fontSize(8)
        .fillColor('#64748b')
        .text(label + (continuation ? ' (continued)' : ''), 42, doc.y, { width });
      const top = doc.y + 4,
        available = doc.page.height - 70 - top;
      doc.font('Inter').fontSize(10);
      let count = value.length;
      if (doc.heightOfString(value, { width }) > available) {
        let low = 1,
          high = value.length;
        while (low < high) {
          const mid = Math.ceil((low + high) / 2);
          if (doc.heightOfString(value.slice(0, mid), { width }) <= available) low = mid;
          else high = mid - 1;
        }
        count = low;
      }
      doc.fillColor('#0f172a').text(value.slice(0, count), 42, top, { width });
      value = value.slice(count);
      doc.y += 13;
      if (value.length) {
        continuation = true;
        doc.addPage();
      }
    }
  };
  const statusY = doc.y;
  doc
    .roundedRect(42, statusY, width, 28, 5)
    .fill(valid ? '#eaf5ef' : pending ? '#fff6df' : '#fce8e8');
  doc
    .font('InterBold')
    .fontSize(10)
    .fillColor(valid ? '#166534' : pending ? '#854d0e' : '#991b1b')
    .text(receipt.status, 54, statusY + 8, { width: width - 24 });
  doc.y = statusY + 43;
  field('Customer', receipt.customer);
  field('Property', `Shop ${receipt.shop_no} · ${receipt.floor} · Sale #${receipt.sale_id}`);
  ensure(83);
  const amountY = doc.y;
  doc.roundedRect(42, amountY, width, 70, 7).fill('#005288');
  doc
    .font('Inter')
    .fontSize(9)
    .fillColor('#dbeafe')
    .text(valid ? 'AMOUNT RECEIVED' : 'PAYMENT ENTRY AMOUNT', 56, amountY + 12, {
      width: width - 28,
    });
  doc
    .font('InterBold')
    .fontSize(23)
    .fillColor('white')
    .text(pdfMoney(receipt.amount), 56, amountY + 30, { width: width - 28 });
  doc.y = amountY + 87;
  field(
    'Payment details',
    `${pdfDate(receipt.received_on)} · ${receipt.mode === 'mom' ? 'MoM' : receipt.mode === 'bank' ? 'Bank transfer' : receipt.mode.charAt(0).toUpperCase() + receipt.mode.slice(1)} · ${receipt.purpose}`,
  );
  if (receipt.reference)
    field(
      receipt.mode === 'mom'
        ? 'MoM reference'
        : receipt.mode === 'cheque'
          ? 'Cheque number'
          : 'Reference',
      receipt.reference,
    );
  if (valid) {
    ensure(85);
    doc
      .font('InterBold')
      .fontSize(8)
      .fillColor('#64748b')
      .text('PAYMENT ALLOCATION', 42, doc.y, { width });
    doc.y += 6;
    for (const [label, value] of [
      ['Property principal', receipt.principal],
      ['Late fees', receipt.fees],
      ['Unallocated advance', receipt.advance],
    ]) {
      const y = doc.y;
      doc
        .font('Inter')
        .fontSize(9)
        .fillColor('#334155')
        .text(label, 42, y, { width: width / 2 });
      doc
        .font('InterBold')
        .fillColor('#0f172a')
        .text(pdfMoney(value), 42 + width / 2, y, { width: width / 2, align: 'right' });
      doc.y = y + 18;
    }
  } else {
    field(
      'Payment validity',
      pending
        ? 'Funds have not been confirmed or applied. This acknowledgment is not a confirmed payment receipt.'
        : 'This payment has been invalidated and is not a valid receipt of funds.',
    );
  }
  ensure(75);
  doc.y += 8;
  doc
    .font('Inter')
    .fontSize(8)
    .fillColor('#475569')
    .text(`Recorded by: ${receipt.entered_by || 'Not recorded'}`, 42, doc.y, { width });
  if (receipt.confirmed_at)
    doc.text(
      `Confirmed by: ${receipt.confirmed_by || 'Not recorded'} · ${pdfDate(receipt.confirmed_at, true)} (Pakistan time)`,
      42,
      doc.y + 5,
      { width },
    );
  ensure(50);
  const signatureY = doc.y + 27;
  doc
    .moveTo(42, signatureY)
    .lineTo(42 + width * 0.43, signatureY)
    .strokeColor('#94a3b8')
    .stroke();
  doc
    .moveTo(42 + width * 0.57, signatureY)
    .lineTo(42 + width, signatureY)
    .stroke();
  doc
    .font('Inter')
    .fontSize(8)
    .text('Authorized signature', 42, signatureY + 7, { width: width * 0.43 });
  doc.text('Customer signature', 42 + width * 0.57, signatureY + 7, { width: width * 0.43 });
  doc.y = signatureY + 30;
  if (receipt.legacy_company) {
    ensure(35);
    doc
      .fontSize(7)
      .text(
        'Historical receipt: current company details are shown because original letterhead details were not recorded.',
        42,
        doc.y,
        { width },
      );
  }
  const pages = doc.bufferedPageRange();
  for (let p = 0; p < pages.count; p++) {
    doc.switchToPage(p);
    doc.page.margins.bottom = 0;
    doc
      .font('Inter')
      .fontSize(7)
      .fillColor('#64748b')
      .text(
        `Receipt #${receipt.id} · ${receipt.status}${p ? ' · Continuation' : ''} · Page ${p + 1} of ${pages.count}`,
        42,
        doc.page.height - 35,
        { width, align: 'center', lineBreak: false },
      );
  }
  return doc;
}
