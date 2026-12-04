import { z } from 'zod';

// One place that turns validation problems into sentences staff can act on.
const names: Record<string, string> = {
  customer_id: 'Customer',
  shop_id: 'Shop',
  sale_id: 'Sale',
  type_id: 'Customer type',
  floor_id: 'Floor',
  officer_id: 'Sales officer',
  cnic: 'CNIC',
  cheque_no: 'Cheque or MoM number',
  reference: 'Payment reference',
  whatsapp: 'WhatsApp number',
  phone: 'Phone number',
  mobile: 'Mobile number',
  email: 'Email address',
  discount_pct: 'Discount (%)',
  additional_discount_amount: 'Additional discount',
  booking_amount: 'Booking amount',
  booking_date: 'Booking date',
  booking_gross: 'Booking amount',
  historical_rate: 'Rate per square foot',
  backdate_reason: 'Reason for the past date',
  period_months: 'Number of months',
  due_day: 'Due day of the month',
  due_date: 'due date',
  area_sqft: 'Area (sq ft)',
  rate_per_sqft: 'Rate per square foot',
  corner_premium_pct: 'Corner premium (%)',
  road_facing_pct: 'Road-facing percentage',
  is_corner: 'Corner shop',
  is_road_facing: 'Road facing',
  shop_no: 'Shop number',
  sort_order: 'Display order',
  grace_days: 'Grace days',
  late_fee_pct_month: 'Late fee per month (%)',
  promise_date: 'Promise date',
  promise_amount: 'Promised amount',
  received_on: 'Date received',
  instrument_date: 'Cheque / transfer date',
  on_account_of: 'On account of',
  public_note: 'Note',
  public_notes: 'Sale notes',
  father_husband_name: 'Father’s / husband’s name',
  residential_address: 'Residential address',
  place: 'Application place',
  expected_version: 'Record version',
};

export function fieldName(path: readonly PropertyKey[]): string {
  const parts = path.map(String);
  const last = [...parts].reverse().find((part) => !/^\d+$/.test(part)) || '';
  const plain = names[last] || last.replaceAll('_', ' ') || 'This field';
  const sentence = plain.charAt(0).toUpperCase() + plain.slice(1);
  const lower = /^(CNIC|WhatsApp)/.test(plain)
    ? plain
    : plain.charAt(0).toLowerCase() + plain.slice(1);
  if (parts.includes('nominee_override')) return `Nominee ${lower}`;
  const index = parts.findIndex((part) => /^\d+$/.test(part));
  if (index > 0 && ['payments', 'dates', 'custom'].includes(parts[index - 1]))
    return `Payment ${Number(parts[index]) + 1} ${lower}`;
  return sentence;
}

type Issue = {
  code?: string;
  path?: PropertyKey[];
  input?: unknown;
  origin?: string;
  format?: string;
  minimum?: number | bigint;
  maximum?: number | bigint;
  inclusive?: boolean;
};

export function friendlyMessage(issue: Issue): string {
  const path = issue.path || [];
  const name = fieldName(path);
  const last = String(path.at(-1) ?? '');
  const empty = issue.input === undefined || issue.input === null || issue.input === '';
  if (last.endsWith('cnic'))
    return empty
      ? `Enter the ${name.replace('Nominee CNIC', 'nominee CNIC')}.`
      : `${name} must be 13 digits written like 42101-1234567-1.`;
  if (last.endsWith('_id')) return `Choose a ${name.toLowerCase()}.`;
  if (empty) return `${name} is required.`;
  switch (issue.code) {
    case 'too_small':
      if (issue.origin === 'string') return `${name} needs at least ${issue.minimum} characters.`;
      if (issue.origin === 'array') return `${name}: add at least ${issue.minimum}.`;
      return `${name} must be ${issue.inclusive ? 'at least' : 'more than'} ${issue.minimum}.`;
    case 'too_big':
      if (issue.origin === 'string')
        return `${name} is too long. Use no more than ${issue.maximum} characters.`;
      if (issue.origin === 'array') return `${name}: no more than ${issue.maximum} are allowed.`;
      return `${name} cannot be more than ${issue.maximum}.`;
    case 'invalid_format':
      if (issue.format === 'email') return 'Enter a valid email address, like name@example.com.';
      if (issue.format === 'url') return `${name} must be a web address starting with https://.`;
      return `${name} is not in the right format.`;
    case 'invalid_type':
      return `${name} is not filled in correctly.`;
    case 'not_multiple_of':
      return `${name} can have at most two decimal places.`;
    case 'unrecognized_keys':
      return 'This page is out of date. Refresh it and try again.';
    default:
      return `Check ${name.charAt(0).toLowerCase() + name.slice(1)}.`;
  }
}

z.config({ customError: (issue) => friendlyMessage(issue as Issue) });
