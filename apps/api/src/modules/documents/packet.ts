import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Decimal } from 'decimal.js';
import { business, paymentLabel, undatedLabel } from '@aero-group/contracts';
import { pdfMoney, pdfDate } from './receipt.js';
import { renderUrdu, urduCondition } from './urdu.js';
const require = createRequire(import.meta.url);
export type PacketDocument = { snapshot: any; id?: number; version?: number; cancelled?: boolean };
export function renderPacket(packet: PacketDocument) {
  const { snapshot: p } = packet,
    s = p.sale,
    c = p.customer,
    a = c.application_details || {},
    v = a.values || {},
    sh = p.shop;
  const company = { ...business, ...p.company },
    width = 511,
    left = 42;
  const doc = new PDFDocument({
    size: 'A4',
    margin: 42,
    bufferPages: true,
    info: { Title: `Aero City Centre - application packet - sale ${s.id}`, Author: 'Aero Group' },
  });
  doc.registerFont('Inter', require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff'));
  doc.registerFont('Bold', require.resolve('@fontsource/inter/files/inter-latin-600-normal.woff'));
  let section = 'Application form';
  const identifier = `Sale #${s.id} | ${packet.id ? 'Document #' + packet.id + ' / version ' + packet.version : 'UNISSUED PREVIEW'} | Schedule version ${s.revision}`;
  function header() {
    doc.rect(0, 0, 595, 8).fill('#005288');
    doc.rect(0, 8, 595, 2).fill('#C5AA02');
    doc.image(
      fileURLToPath(new URL('../../../../web/public/brand/logo.png', import.meta.url)),
      42,
      23,
      { fit: [48, 50] },
    );
    doc.font('Bold').fontSize(18).fillColor('#005288').text('Aero Group', 104, 24, { width: 449 });
    doc
      .font('Inter')
      .fontSize(8)
      .fillColor('#334155')
      .text(String(company.organization), 104, 48, { width: 449 });
    doc
      .fontSize(7)
      .text(
        `${company.address}\n${company.email} | ${company.phone} | ${company.mobile}`,
        104,
        62,
        { width: 449 },
      );
    doc
      .font('Bold')
      .fontSize(14)
      .fillColor('#005288')
      .text('AERO CITY CENTRE — ' + section.toUpperCase(), 42, 105, { width });
    doc.font('Inter').fontSize(7).fillColor('#475569').text(identifier, 42, 128, { width });
    if (packet.cancelled)
      doc
        .font('Bold')
        .fillColor('#991b1b')
        .text('CANCELLED — HISTORICAL DOCUMENT', 42, 141, { width });
    doc.y = packet.cancelled ? 163 : 150;
    doc.page.margins.top = doc.y;
  }
  header();
  doc.on('pageAdded', header);
  const ensure = (height: number) => {
    if (doc.y + height > doc.page.height - 65) doc.addPage();
  };
  const paragraph = (text: string, size = 9) => {
    // PDFKit's own line wrapper creates continuation pages through the same pageAdded header.
    ensure(28);
    doc
      .font('Inter')
      .fontSize(size)
      .fillColor('#0f172a')
      .text(text.replace(/\r/g, ''), left, doc.y, { width, lineGap: 3 });
    doc.y += 9;
  };
  const field = (label: string, value: unknown) => {
    ensure(40);
    doc
      .font('Inter')
      .fontSize(9)
      .fillColor('#334155')
      .text(label + ': ' + String(value ?? ''), left, doc.y, { width, lineGap: 3 });
    const y = doc.y + 5;
    doc
      .moveTo(left, y)
      .lineTo(left + width, y)
      .strokeColor('#94a3b8')
      .lineWidth(0.5)
      .stroke();
    doc.y = y + 7;
  };
  const signatures = () => {
    ensure(64);
    const y = doc.y + 28;
    doc
      .moveTo(left, y)
      .lineTo(266, y)
      .moveTo(328, y)
      .lineTo(553, y)
      .strokeColor('#64748b')
      .stroke();
    doc
      .font('Inter')
      .fontSize(8)
      .fillColor('#334155')
      .text('Signature of Joint Applicant (if any)', left, y + 7, { width: 224 })
      .text('Signature of Applicant/Allottee', 328, y + 7, { width: 225 });
    doc.y = y + 30;
  };
  const next = (title: string) => {
    section = title;
    doc.addPage();
  };
  const ruledRow = (cells: { label: string; value: unknown; width: number }[]) => {
    doc.font('Inter').fontSize(9);
    const height = Math.max(
      27,
      ...cells.map(
        (cell) =>
          doc.heightOfString(cell.label + ': ' + String(cell.value ?? ''), {
            width: cell.width - 10,
          }) + 14,
      ),
    );
    if (height > 550) {
      for (const cell of cells) field(cell.label, cell.value);
      return;
    }
    ensure(height);
    const y = doc.y;
    let x = left;
    for (const cell of cells) {
      doc
        .font('Inter')
        .fontSize(9)
        .fillColor('#334155')
        .text(cell.label + ': ' + String(cell.value ?? ''), x, y, {
          width: cell.width - 10,
          lineGap: 2,
        });
      x += cell.width;
    }
    doc
      .moveTo(left, y + height - 7)
      .lineTo(left + width, y + height - 7)
      .strokeColor('#94a3b8')
      .lineWidth(0.5)
      .stroke();
    doc.y = y + height;
  };
  const identityRow = (label: string, value: unknown, identity: string) => {
    doc.font('Inter').fontSize(9);
    const height = Math.max(
      29,
      doc.heightOfString(label + ': ' + String(value ?? ''), { width: 235 }) + 14,
    );
    ensure(height);
    const y = doc.y;
    doc.fillColor('#334155').text(label + ': ' + String(value ?? ''), left, y, { width: 235 });
    doc.text('C.N.I.C.#', 287, y, { width: 57 });
    if (identity === 'N/A') doc.text('N/A', 350, y, { width: 200 });
    else
      for (let i = 0; i < 15; i++) {
        const x = 350 + i * 13.4;
        doc
          .rect(x, y - 2, 13.4, 17)
          .strokeColor('#94a3b8')
          .lineWidth(0.5)
          .stroke();
        doc.text(identity?.[i] || '', x, y + 1, { width: 13.4, align: 'center', lineBreak: false });
      }
    doc
      .moveTo(left, y + height - 7)
      .lineTo(left + width, y + height - 7)
      .stroke();
    doc.y = y + height;
  };
  const optional = (key: string) =>
    a.not_applicable?.includes(key)
      ? 'N/A'
      : key === 'postal_address' && a.postal_same_as_residential
        ? a.residential_address
        : v[key] || '';
  paragraph(
    'Dear Sir,\nI/We, the undersigned request you to please register My/Our names for booking of Shop/Office in your project “AERO CITY CENTRE” in My/Our favor. My/Our particulars are as under:',
  );
  ruledRow([
    { label: 'SHOP/OFFICE No.', value: sh.shop_no, width: 180 },
    { label: 'Size', value: sh.dimensions, width: 170 },
    { label: 'Floor', value: p.floor, width: 161 },
  ]);
  field('Name', c.name);
  field('Father’s/Husband’s Name', a.father_husband_name);
  field('Postal Address', optional('postal_address'));
  field('Residential Address', a.residential_address);
  field('Email', a.not_applicable?.includes('email') ? 'N/A' : c.email);
  ruledRow([
    { label: 'Phone: Off.', value: optional('office_phone'), width: 170 },
    { label: 'Res.', value: optional('residential_phone'), width: 170 },
    { label: 'Cell', value: c.phone, width: 171 },
  ]);
  ruledRow([
    { label: 'Overseas Country', value: optional('overseas_country'), width: 190 },
    { label: 'City', value: optional('overseas_city'), width: 160 },
    { label: 'Zip Code', value: optional('overseas_postal_code'), width: 161 },
  ]);
  field('Overseas Address', optional('overseas_address'));
  identityRow('Nationality', a.nationality, c.cnic);
  const nominee = s.application?.nominee_override;
  identityRow(
    'Nominee',
    nominee?.name ?? optional('nominee_name'),
    nominee?.cnic ?? optional('nominee_cnic'),
  );
  field('Relation', nominee?.relationship ?? optional('nominee_relationship'));
  ruledRow([
    { label: 'Occupation', value: optional('occupation'), width: 170 },
    { label: 'Company Name', value: optional('company_name'), width: 185 },
    { label: 'Designation', value: optional('designation'), width: 156 },
  ]);
  paragraph(
    'We hereby declare that I/We have read the terms and conditions of booking/allocation in the project, printed in this application form and I/We accept the same. I/We further declare that I/We shall abide by the existing terms and conditions and those, which may be prescribed by you for the purchase of a shop/office in this project from time to time.',
  );
  field('Date / Place', `${pdfDate(s.sold_on)} / ${s.application?.place || ''}`);
  paragraph('Your’s faithfully');
  signatures();
  next('Terms and conditions');
  paragraph(
    p.terms.id
      ? `${p.terms.published ? 'Published' : 'Unpublished'} terms version ${p.terms.id}`
      : 'Terms have not been published.',
    8,
  );
  for (const line of String(p.terms.body || '')
    .split(/\r?\n/)
    .filter(Boolean))
    paragraph(line);
  if (p.terms.notes) {
    // Keep the closing notes and acceptance together when they fit on one page.
    doc.font('Inter').fontSize(9);
    const closingHeight = doc.heightOfString(String(p.terms.notes), { width, lineGap: 3 }) + 130;
    ensure(Math.min(closingHeight, doc.page.height - doc.page.margins.top - 65));
    paragraph('PAYMENT SCHEDULE NOTES', 11);
    paragraph(String(p.terms.notes));
  }
  ensure(100);
  paragraph('Date: ____________________     Read, Understood & Accepted');
  signatures();
  next('Pricing summary');
  const row = (label: string, value: unknown) => {
    doc.font('Inter').fontSize(9);
    const labelHeight = doc.heightOfString(label, { width: 330 });
    doc.font('Bold');
    const valueHeight = doc.heightOfString(String(value ?? ''), { width: 178 });
    const height = Math.max(20, labelHeight + 8, valueHeight + 8);
    ensure(height);
    const y = doc.y;
    doc.font('Inter').fillColor('#0f172a').text(label, left, y, { width: 330 });
    doc.font('Bold').text(String(value ?? ''), 375, y, { width: 178, align: 'right' });
    doc.y = y + height;
    doc
      .moveTo(left, doc.y - 5)
      .lineTo(553, doc.y - 5)
      .strokeColor('#cbd5e1')
      .stroke();
  };
  row('DATE', pdfDate(s.sold_on));
  row('CUSTOMER NAME', c.name);
  row('CUSTOMER TYPE', c.customer_type || p.customer_type || '');
  row('SHOP NO. / FLOOR', `${sh.shop_no} / ${p.floor}`);
  row('SIZE / SQFT AREA', `${sh.dimensions || ''} / ${sh.area_sqft}`);
  row('RATE', s.pricing_rate ? pdfMoney(s.pricing_rate) : '');
  row('ACTUAL COST', pdfMoney(s.list_price));
  row('CORNER ' + s.corner_premium_pct + '%', pdfMoney(s.corner_premium_amount || 0));
  row(
    'ROAD FACING ' + (s.road_facing_direction || 'premium') + ' ' + (s.road_facing_pct || 0) + '%',
    pdfMoney(s.road_facing_amount || 0),
  );
  const road = new Decimal(s.road_facing_amount || 0),
    corner = new Decimal(s.corner_premium_amount || 0),
    base = new Decimal(s.list_price);
  row(
    'TOTAL EXTRAS',
    pdfMoney(corner.plus(s.road_facing_direction === 'premium' ? road : 0).toFixed(2)),
  );
  row(
    'TOTAL COST',
    pdfMoney(
      base
        .plus(corner)
        .plus(s.road_facing_direction === 'premium' ? road : 0)
        .toFixed(2),
    ),
  );
  const rows: any[] = p.schedule || [];
  const booking = rows.find((r) => r.kind === 'booking');
  const onBooking = s.discount_basis === 'booking',
    received = p.agreed_booking_amount ?? s.staged_plan?.booking_amount ?? booking?.amount ?? 0,
    percentOff = new Decimal(onBooking ? s.booking_gross : base)
      .mul(s.discount_pct)
      .div(100)
      .toDecimalPlaces(2);
  row('DOWN PAYMENT (agreed booking)', pdfMoney(onBooking ? String(s.booking_gross) : received));
  row(
    'DISCOUNT ' + Number(s.discount_pct) + (onBooking ? '% OF BOOKING' : '%'),
    pdfMoney(percentOff.toFixed(2)),
  );
  row('ADDITIONAL DISCOUNT', pdfMoney(s.additional_discount_amount || 0));
  if (s.road_facing_direction === 'discount')
    row('ROAD-FACING DISCOUNT', pdfMoney(road.toFixed(2)));
  row(
    'TOTAL DISCOUNT',
    pdfMoney(
      percentOff
        .plus(s.additional_discount_amount || 0)
        .plus(s.road_facing_direction === 'discount' ? road : 0)
        .toFixed(2),
    ),
  );
  if (onBooking) row('DOWN PAYMENT PAYABLE AFTER DISCOUNT', pdfMoney(received));
  row('FINAL COST', pdfMoney(s.net_price));
  row('PER SQFT RATE', pdfMoney(new Decimal(s.net_price).div(sh.area_sqft).toFixed(2)));
  paragraph('SCHEDULE', 11);
  for (const kind of [...new Set(rows.map((r) => r.kind))]) {
    const group = rows.filter((r) => r.kind === kind && !r.retired),
      total = group.reduce((n, r) => n.plus(r.amount), new Decimal(0));
    if (!group.length) continue;
    const equal = group.every((r) => new Decimal(r.amount).eq(group[0].amount));
    row(
      ((
        {
          monthly: 'Monthly installments',
          quarterly: 'Quarterly installments',
          semiannual: 'Semiannual installments',
          booking: 'On booking',
          allocation: 'On allocation',
          confirmation: 'On confirmation',
          work_start: 'Start of work',
          possession: 'On possession',
          extra: 'Extra principal payments',
          custom: 'Scheduled payments',
          unscheduled: 'Balance without schedule',
        } as Record<string, string>
      )[kind] || kind) +
        (group.length > 1
          ? equal
            ? ` — ${group.length} × ${pdfMoney(group[0].amount)}`
            : ` — ${group.length} payments (${kind === 'custom' ? '' : 'rounding differences; '}see detailed schedule)`
          : ''),
      pdfMoney(total.toFixed(2)),
    );
  }
  const retained = rows.filter((r) => r.retired).reduce((n, r) => n.plus(r.amount), new Decimal(0));
  if (!retained.isZero())
    row('Retained obligations from earlier plans', pdfMoney(retained.toFixed(2)));
  row('TOTAL', pdfMoney(s.net_price));
  if (s.public_notes) paragraph('Notes: ' + s.public_notes);
  ensure(120);
  renderUrdu(doc, urduCondition, left, doc.y, width);
  next('Detailed payment schedule');
  paragraph(
    `Customer: ${c.name} | Shop ${sh.shop_no} | ${p.floor}\nPayment position saved at ${pdfDate(p.generated_at, true)} (Pakistan time). Principal and late fees are separate.`,
    8,
  );
  const headings = ['Payment / due date', 'Scheduled PKR', 'Paid PKR', 'Remaining PKR', 'Fees PKR'],
    xs = [42, 245, 322, 399, 476],
    ws = [195, 73, 73, 73, 77];
  const tableHead = () => {
    ensure(34);
    const y = doc.y;
    doc.rect(left, y, width, 27).fill('#e8eff5');
    headings.forEach((h, i) =>
      doc
        .font('Bold')
        .fontSize(7)
        .fillColor('#005288')
        .text(h, xs[i] + 3, y + 8, { width: ws[i] - 6, align: i ? 'right' : 'left' }),
    );
    doc.y = y + 33;
  };
  tableHead();
  let page = doc.bufferedPageRange().count;
  for (const r of rows) {
    ensure(34);
    if (doc.bufferedPageRange().count !== page) {
      tableHead();
      page = doc.bufferedPageRange().count;
    }
    const y = doc.y;
    const vals = [
      `${paymentLabel(r)}\n${r.due_date ? pdfDate(r.due_date) : undatedLabel(r.kind)}`,
      r.amount,
      r.paid_amount,
      r.unpaid ?? new Decimal(r.amount).minus(r.paid_amount || 0).toFixed(2),
      r.fee_due || 0,
    ];
    vals.forEach((value, i) =>
      doc
        .font('Inter')
        .fontSize(7)
        .fillColor('#0f172a')
        .text(i ? pdfMoney(value).replace('PKR ', '') : String(value), xs[i] + 3, y, {
          width: ws[i] - 6,
          align: i ? 'right' : 'left',
        }),
    );
    doc.y = y + 30;
    doc
      .moveTo(left, doc.y - 6)
      .lineTo(553, doc.y - 6)
      .strokeColor('#e2e8f0')
      .stroke();
  }
  for (const [label, key] of [
    ['Principal scheduled', 'amount'],
    ['Confirmed principal paid', 'paid_amount'],
    ['Principal remaining', 'unpaid'],
    ['Outstanding fees', 'fee_due'],
  ])
    row(label, pdfMoney(rows.reduce((n, r) => n.plus(r[key] || 0), new Decimal(0)).toFixed(2)));
  const pages = doc.bufferedPageRange();
  for (let i = 0; i < pages.count; i++) {
    doc.switchToPage(i);
    doc.page.margins.bottom = 0;
    doc
      .font('Inter')
      .fontSize(7)
      .fillColor('#64748b')
      .text(`${identifier} | Page ${i + 1} of ${pages.count}`, 42, 810, {
        width,
        align: 'center',
        lineBreak: false,
      });
  }
  return doc;
}
