import { it, expect, beforeAll, afterAll } from 'vitest';
import { createDatabase } from './database';
import type { PGlite } from '@electric-sql/pglite';
import { applicationOptionalFields, applicationDetailsSchema } from '@aero-group/contracts';
import { applicationChecklist, checkInstrument } from '../apps/api/src/modules/documents/packets';
import { amountInWords, renderReceipt } from '../apps/api/src/modules/documents/receipt';
import { urduLines, urduCondition } from '../apps/api/src/modules/documents/urdu';
import { renderPacket } from '../apps/api/src/modules/documents/packet';
let db: PGlite;
beforeAll(async () => {
  db = await createDatabase();
}, 30000);
afterAll(async () => {
  await db?.close();
});
const customer = {
  name: 'Fictional Applicant',
  cnic: '42101-1234567-1',
  phone: '03001234567',
  application_details: {
    father_husband_name: 'Fictional Parent',
    nationality: 'Pakistani',
    residential_address: 'Test address',
    not_applicable: [...applicationOptionalFields],
  },
};
it('requires explicit applicability without inventing historical details', () => {
  expect(applicationChecklist({ name: 'Legacy' }, {}, {}).complete).toBe(false);
  expect(applicationChecklist(customer, { dimensions: '9 x 9' }).complete).toBe(true);
  const changed = structuredClone(customer);
  changed.application_details.not_applicable = changed.application_details.not_applicable.filter(
    (k) => k !== 'postal_address',
  );
  expect(
    applicationChecklist(changed, { dimensions: '9 x 9' }).missing.map((r) => r.field),
  ).toContain('postal_address');
  expect(
    applicationChecklist(
      {
        ...changed,
        application_details: { ...changed.application_details, postal_same_as_residential: true },
      },
      { dimensions: '9 x 9' },
    ).complete,
  ).toBe(true);
  expect(
    applicationDetailsSchema.parse({ values: { occupation: 'Teacher' } }).values?.occupation,
  ).toBe('Teacher');
});
it('keeps nominee overrides separate and rejects conflicting N/A values', () => {
  const changed = {
    ...customer,
    application_details: {
      ...customer.application_details,
      values: { nominee_name: 'Conflicting name' },
    },
  };
  expect(applicationChecklist(changed, { dimensions: '9 x 9' }).complete).toBe(false);
  expect(
    applicationChecklist(
      changed,
      { dimensions: '9 x 9' },
      {
        place: 'Karachi',
        nominee_override: { name: 'Override', cnic: '42101-1234567-1', relationship: 'Child' },
      },
    ).complete,
  ).toBe(true);
});
it('requires instrument values or explicit N/A for noncash payments', () => {
  expect(() => checkInstrument('cash', undefined)).not.toThrow();
  expect(() => checkInstrument('bank', {})).toThrow();
  expect(() =>
    checkInstrument('mom', { bank: 'Test', branch: 'Test', instrument_date: '2026-12-01' }),
  ).not.toThrow();
  expect(() =>
    checkInstrument('cheque', { not_applicable: ['bank', 'branch', 'instrument_date'] }),
  ).not.toThrow();
  expect(() =>
    checkInstrument('bank', {
      bank: 'Test',
      not_applicable: ['bank', 'branch', 'instrument_date'],
    }),
  ).toThrow();
});
it('applies independent road and corner adjustments with half-percent rounding', async () => {
  await db.exec(
    "UPDATE shops SET area_sqft=10,rate_per_sqft=100000,is_corner=true,is_road_facing=true WHERE id=1;INSERT INTO customers(name,type_id) VALUES('Road fixture',1);",
  );
  const q = async () =>
    (
      await db.query<any>(
        'SELECT fn_quote_sale((SELECT max(id) FROM customers),1,10,25000,NULL,current_date,NULL,1000000) p',
      )
    ).rows[0].p;
  await db.exec(
    "UPDATE document_pricing_settings SET road_facing_direction='premium',road_facing_pct=5.5",
  );
  const premium = await q();
  expect(Number(premium.net_price)).toBe(1030000);
  expect(Number(premium.road_facing_amount)).toBe(55000);
  await db.exec(
    "UPDATE document_pricing_settings SET road_facing_direction='discount',road_facing_pct=5.5",
  );
  expect(Number((await q()).net_price)).toBe(920000);
  await expect(
    db.query(
      'SELECT fn_quote_sale((SELECT max(id) FROM customers),1,100,0,NULL,current_date,NULL,500000)',
    ),
  ).rejects.toThrow('less than the booking amount');
  await db.exec('UPDATE shops SET is_road_facing=false WHERE id=1');
  expect(Number((await q()).net_price)).toBe(975000);
});
it('uses exact international words including paisa', () => {
  expect(amountInWords('1')).toBe('One rupee only');
  expect(amountInWords('150000')).toBe('One hundred fifty thousand rupees only');
  expect(amountInWords('1000000.05')).toBe('One million rupees and five paisa only');
  expect(amountInWords('999999999999.99')).toContain('Nine hundred ninety nine billion');
  expect(urduLines(urduCondition, 511).join(' ')).toBe(urduCondition);
});
it('starts all packet sections on separate pages and reconciles a pending booking summary', async () => {
  const doc = renderPacket({
    id: 8,
    version: 1,
    snapshot: {
      template_version: 2,
      agreed_booking_amount: '90000',
      generated_at: '2026-12-01T05:00:00Z',
      sale: {
        id: 9,
        revision: 1,
        sold_on: '2026-12-01',
        application: { place: 'Karachi' },
        list_price: '1000000',
        net_price: '900000',
        discount_pct: '10',
        additional_discount_amount: '0',
        corner_premium_pct: '0',
        corner_premium_amount: '0',
        road_facing_pct: '0',
        road_facing_amount: '0',
        road_facing_direction: 'premium',
        pricing_rate: '10000',
      },
      customer: { ...customer, id: 10, customer_type: 'Individual' },
      shop: { shop_no: 'G-9', dimensions: '10 x 10', area_sqft: '100' },
      floor: 'Ground',
      terms: {
        id: 2,
        published: true,
        body: '1. The applicant shall pay installments as per the agreed schedule.',
      },
      schedule: [
        {
          seq: 0,
          kind: 'booking',
          due_date: '2026-12-01',
          amount: '90000',
          paid_amount: '0',
          unpaid: '90000',
          fee_due: '0',
        },
        ...[1, 2, 3].map((seq) => ({
          seq,
          kind: 'monthly',
          due_date: `2027-0${seq}-10`,
          amount: '270000',
          paid_amount: '0',
          unpaid: '270000',
          fee_due: '0',
        })),
      ],
    },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', resolve);
    doc.on('error', reject);
  });
  doc.end();
  await done;
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({
    data: new Uint8Array(Buffer.concat(chunks)),
    useSystemFonts: false,
  }).promise;
  expect(pdf.numPages).toBe(4);
  const pages: string[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  for (const [index, heading] of [
    'APPLICATION FORM',
    'TERMS AND CONDITIONS',
    'PRICING SUMMARY',
    'DETAILED PAYMENT SCHEDULE',
  ].entries())
    expect(pages[index]).toContain(heading);
  expect(pages[0]).toContain('Signature of Applicant/Allottee');
  expect(pages[2]).toContain('PKR 90,000.00');
  expect(pages.join(' ')).not.toContain('undefined');
  expect(pages.join(' ')).not.toContain('NaN');
  await pdf.cleanup();
});
it('freezes road pricing and receipt particulars while allowing later payment confirmation', async () => {
  await db.exec(
    "BEGIN;SET app.actor_id='4';UPDATE shops SET is_road_facing=true,is_corner=true,corner_premium_pct=10 WHERE id=1;UPDATE document_pricing_settings SET road_facing_direction='premium',road_facing_pct=5;",
  );
  try {
    await db.query("SELECT set_config('app.instrument_details',$1,true)", [
      JSON.stringify({
        bank: 'Fixture Bank',
        branch: 'Fixture Branch',
        instrument_date: '2026-11-01',
        not_applicable: [],
        on_account_of: 'Booking',
      }),
    ]);
    const sale = (
      await db.query<any>(
        "SELECT fn_create_staged_sale((SELECT max(id) FROM customers),1,4,10,0,NULL,current_date,NULL,'', $1::jsonb,$2::jsonb) id",
        [
          JSON.stringify({
            booking_amount: '90000',
            period_months: 12,
            larger_installments: 'none',
          }),
          JSON.stringify({ mode: 'bank' }),
        ],
      )
    ).rows[0].id;
    const r = (await db.query<any>('SELECT * FROM receipts WHERE sale_id=$1', [sale])).rows[0];
    expect(r.instrument_details.bank).toBe('Fixture Bank');
    expect(r.identity_snapshot.shop.is_road_facing).toBe(true);
    expect(r.confirmation_status).toBe('pending');
    await db.exec(
      "UPDATE document_pricing_settings SET road_facing_direction='discount',road_facing_pct=20;UPDATE shops SET is_road_facing=false WHERE id=1",
    );
    const revised = (
      await db.query<any>(
        'SELECT fn_quote_sale((SELECT max(id) FROM customers),1,20,0,NULL,current_date,$1) p',
        [sale],
      )
    ).rows[0].p;
    expect(revised.road_facing_direction).toBe('premium');
    expect(Number(revised.road_facing_pct)).toBe(5);
    expect(Number(revised.net_price)).toBe(1132000);
    await db.query('SELECT fn_confirm_payment($1,3)', [r.id]);
    expect(
      (await db.query<any>('SELECT confirmation_status FROM receipts WHERE id=$1', [r.id])).rows[0]
        .confirmation_status,
    ).toBe('confirmed');
    await expect(
      db.query("UPDATE receipts SET identity_snapshot='{}' WHERE id=$1", [r.id]),
    ).rejects.toThrow('immutable');
  } finally {
    await db.exec('ROLLBACK');
  }
});
it('embeds fonts and produces a complete compact receipt', async () => {
  const doc = renderReceipt({
    id: 1,
    sale_id: 2,
    customer: 'Fictional Applicant',
    shop_no: 'G-1',
    floor: 'Ground',
    amount: '150000.25',
    received_on: '2026-12-01',
    mode: 'cash',
    reference: null,
    purpose: 'booking',
    status: 'CONFIRMED',
    principal: '150000.25',
    fees: '0',
    advance: '0',
    entered_by: 'Staff',
    confirmed_by: 'Staff',
    confirmed_at: null,
    legacy_company: false,
  });
  const chunks: Buffer[] = [];
  const done = new Promise<void>((resolve, reject) => {
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', resolve);
    doc.on('error', reject);
  });
  doc.end();
  await done;
  expect(Buffer.concat(chunks).subarray(0, 5).toString()).toBe('%PDF-');
});
