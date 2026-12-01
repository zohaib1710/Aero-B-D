import { mkdir, writeFile } from 'node:fs/promises';
import { renderReport } from '../apps/api/dist/modules/documents/render.js';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
await mkdir('artifacts', { recursive: true });
const doc = renderReport({
  title: 'Payment receipt',
  identity: 'SAMPLE ONLY · Receipt #123 · Confirmed',
  scope: 'Demonstration document — no real customer records',
  columns: [
    { key: 'field', label: 'Payment detail' },
    { key: 'value', label: 'Recorded value' },
  ],
  rows: [
    { field: 'Customer', value: 'Sample Customer' },
    { field: 'Shop / sale', value: 'B-01 / Sale #123' },
    { field: 'Received date', value: '1 December 2026' },
    { field: 'Payment method', value: 'Cash' },
    { field: 'Amount received', value: 'PKR 450,000.00' },
    { field: 'Confirmation', value: 'Confirmed' },
    { field: 'Purpose', value: 'Booking payment' },
    { field: 'Unallocated advance', value: 'PKR 0.00' },
  ],
  notes: [
    'This sample demonstrates the company letterhead and document layout.',
    'Received by: ____________________    Customer signature: ____________________',
  ],
});
const chunks = [];
const done = new Promise((resolve, reject) => {
  doc.on('data', (c) => chunks.push(c));
  doc.on('end', resolve);
  doc.on('error', reject);
});
doc.end();
await done;
const bytes = Buffer.concat(chunks);
await writeFile('artifacts/aero-group-letterhead-sample.pdf', bytes);
const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise,
  page = await pdf.getPage(1),
  viewport = page.getViewport({ scale: 1.5 }),
  canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
await page.render({ canvasContext: canvas.getContext('2d'), viewport, canvas }).promise;
await writeFile('artifacts/aero-group-letterhead-sample.png', canvas.toBuffer('image/png'));
await pdf.cleanup();
console.log('Created sample letterhead PDF and PNG in artifacts; demonstration data only.');
