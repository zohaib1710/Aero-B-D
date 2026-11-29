import { it, expect } from 'vitest';
import {
  businessDate,
  amount,
  date,
  canEditCustomer,
  customerSchema,
  type Staff,
} from '@aero-group/contracts';
import { escapeHtml, emailTemplate } from '../apps/api/src/modules/recovery/mail';
it('uses Pakistan business dates across UTC midnight', () => {
  expect(businessDate(new Date('2026-11-28T22:00:00Z'))).toBe('2026-11-29');
});
it('validates money and real dates without changing decimal values', () => {
  expect(amount.parse('999999999999.99')).toBe('999999999999.99');
  expect(amount.safeParse('12.345').success).toBe(false);
  expect(date.safeParse('2026-02-30').success).toBe(false);
  expect(customerSchema.safeParse({ name: 'Customer', type_id: 1, email: 'bad' }).success).toBe(
    false,
  );
});
it('limits officer editing while retaining shared directory policy', () => {
  const officer = { id: 4, role: 'officer' } as Staff;
  expect(canEditCustomer(officer, 5, false)).toBe(false);
  expect(canEditCustomer(officer, 4, false)).toBe(true);
  expect(canEditCustomer(officer, null, true)).toBe(true);
  expect(canEditCustomer({ id: 3, role: 'accounts' } as Staff, null, false)).toBe(true);
});
it('escapes customer supplied content in branded email', () => {
  expect(escapeHtml('<img src=x onerror="alert(1)">')).not.toContain('<img');
  const html = emailTemplate('Customer <script>alert(1)</script>');
  expect(html).toContain('Aero Group');
  expect(html).not.toContain('<script>');
  expect(html).toContain('cid:aero-logo');
});
