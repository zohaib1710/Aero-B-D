import { renderPacket, type PacketDocument } from './packet.js';
import PDFDocument from 'pdfkit';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { business } from '@aero-group/contracts';
import { pdfMoney, renderReceipt, type ReceiptDocument } from './receipt.js';
const require = createRequire(import.meta.url);
export type Report = {
  packet?: PacketDocument;
  title: string;
  identity?: string;
  scope: string;
  company?: Record<string, unknown>;
  columns: { key: string; label: string; money?: boolean }[];
  rows: Record<string, unknown>[];
  notes?: string[];
  landscape?: boolean;
  receipt?: ReceiptDocument;
  summary?: string[];
  customerDocument?: boolean;
  sections?: { title: string; body: string }[];
};
const money = pdfMoney;
const text = (value: unknown) =>
  value === null || value === undefined
    ? '—'
    : value instanceof Date
      ? new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Karachi',
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(value)
      : String(value);
export function renderReport(report: Report) {
  if (report.packet) return renderPacket(report.packet);
  if (report.receipt) return renderReceipt(report.receipt, report.company);
  const doc = new PDFDocument({
    size: 'A4',
    layout: report.landscape ? 'landscape' : 'portrait',
    margins: { top: 145, bottom: 55, left: 36, right: 36 },
    bufferPages: true,
    info: { Title: report.title, Author: 'Aero Group', Subject: report.scope },
  });
  doc.registerFont('Inter', require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff'));
  doc.registerFont(
    'InterBold',
    require.resolve('@fontsource/inter/files/inter-latin-600-normal.woff'),
  );
  const company = { ...business, ...report.company },
    width = doc.page.width - 72;
  const header = () => {
    doc.save();
    doc.rect(0, 0, doc.page.width, 8).fill('#005288');
    doc.rect(0, 8, doc.page.width, 2).fill('#C5AA02');
    doc.image(
      fileURLToPath(new URL('../../../../web/public/brand/logo.png', import.meta.url)),
      36,
      22,
      { fit: [53, 55] },
    );
    doc
      .font('InterBold')
      .fontSize(19)
      .fillColor('#005288')
      .text('Aero Group', 102, 24, { width: width - 66 });
    doc
      .font('Inter')
      .fontSize(9)
      .fillColor('#334155')
      .text(text(company.organization), 102, 48, { width: width - 66 });
    const contactY = doc.y + 4;
    doc
      .fontSize(7.5)
      .text(
        [company.address, `${company.email} · ${company.phone} · ${company.mobile}`]
          .map(text)
          .join('\n'),
        102,
        contactY,
        { width: width - 66 },
      );
    const dividerY = Math.max(99, doc.y + 12);
    doc
      .moveTo(36, dividerY)
      .lineTo(doc.page.width - 36, dividerY)
      .strokeColor('#C5AA02')
      .stroke();
    doc
      .font('InterBold')
      .fontSize(13)
      .fillColor('#0f172a')
      .text(report.title, 36, dividerY + 9, { width });
    doc
      .font('Inter')
      .fontSize(7)
      .fillColor('#475569')
      .text(report.identity || 'Aero Group business report', 36, dividerY + 29, { width });
    const contentY = Math.max(dividerY + 51, doc.y + 8);
    doc.restore();
    doc.page.margins.top = contentY;
    doc.y = contentY;
  };
  header();
  doc.on('pageAdded', header);
  const line = (value: string, size = 8) => {
    doc
      .font('Inter')
      .fontSize(size)
      .fillColor('#334155')
      .text(value, 36, doc.y, { width, lineGap: 3 });
    doc.moveDown(0.4);
  };
  if (!report.customerDocument) line('Scope: ' + report.scope);
  line(
    'Generated: ' +
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Karachi',
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date()) +
      ' (Asia/Karachi)',
  );
  for (const item of report.summary || []) line(item);
  const colWidth = width / report.columns.length;
  const headings = () => {
    if (doc.y > doc.page.height - 95) doc.addPage();
    const y = doc.y;
    doc.rect(36, y, width, 24).fill('#005288');
    report.columns.forEach((c, i) =>
      doc
        .font('InterBold')
        .fontSize(7)
        .fillColor('white')
        .text(c.label, 40 + i * colWidth, y + 5, {
          width: colWidth - 8,
          height: 20,
          align: c.money ? 'right' : 'left',
        }),
    );
    doc.y = y + 28;
  };
  headings();
  if (!report.rows.length) line('No matching records.');
  for (const row of report.rows) {
    doc.font('Inter').fontSize(7);
    const cells = report.columns.map((c) => (c.money ? money(row[c.key]) : text(row[c.key])));
    let remaining = cells;
    do {
      if (doc.y > doc.page.height - 95) {
        doc.addPage();
        headings();
      }
      const height = Math.min(
        doc.page.height - 60 - doc.y,
        Math.max(25, ...remaining.map((v) => doc.heightOfString(v, { width: colWidth - 8 }) + 12)),
      );
      const y = doc.y;
      remaining = remaining.map((v, i) => {
        let count = v.length;
        if (doc.heightOfString(v, { width: colWidth - 8 }) > height - 12) {
          let low = 1,
            high = v.length;
          while (low < high) {
            const mid = Math.ceil((low + high) / 2);
            if (doc.heightOfString(v.slice(0, mid), { width: colWidth - 8 }) <= height - 12)
              low = mid;
            else high = mid - 1;
          }
          count = low;
        }
        doc
          .font('Inter')
          .fontSize(7)
          .fillColor('#0f172a')
          .text(v.slice(0, count), 40 + i * colWidth, y + 5, {
            width: colWidth - 8,
            height: height - 10,
            align: report.columns[i].money ? 'right' : 'left',
          });
        return v.slice(count);
      });
      doc
        .moveTo(36, y + height)
        .lineTo(36 + width, y + height)
        .strokeColor('#e2e8f0')
        .stroke();
      doc.y = y + height + 2;
      if (remaining.some(Boolean)) {
        doc.addPage();
        headings();
      }
    } while (remaining.some(Boolean));
  }
  doc.moveDown(0.8);
  for (const note of report.notes || []) {
    if (doc.y > doc.page.height - 100) doc.addPage();
    line(note);
  }
  for (const section of report.sections || []) {
    doc.addPage();
    doc
      .font('InterBold')
      .fontSize(12)
      .fillColor('#005288')
      .text(section.title, 36, doc.y, { width });
    doc.moveDown(0.6);
    for (const paragraph of section.body.split(/\r?\n/).filter(Boolean)) line(paragraph, 8);
  }
  if (report.customerDocument) {
    if (doc.y > doc.page.height - 160) doc.addPage();
    doc.moveDown(2);
    line('Date: ____________________');
    doc.moveDown(2);
    line(
      'Applicant / allottee: ____________________    Joint applicant (if any): ____________________',
    );
    doc.moveDown(2);
    line('Booked by: ____________________    Authorized signature: ____________________');
  }
  const pages = doc.bufferedPageRange();
  for (let p = 0; p < pages.count; p++) {
    doc.switchToPage(p);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .font('Inter')
      .fontSize(7)
      .fillColor('#64748b')
      .text(
        `${company.website} · ${report.identity || 'Aero Group'} · Page ${p + 1} of ${pages.count}`,
        36,
        doc.page.height - 32,
        { width, align: 'center', lineBreak: false },
      );
    doc.page.margins.bottom = bottom;
  }
  return doc;
}
