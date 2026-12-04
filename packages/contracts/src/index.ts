import { z } from 'zod';
export * from './assistant.js';
export * from './messages.js';

export const roles = ['admin', 'manager', 'accounts', 'officer'] as const;
export type Role = (typeof roles)[number];
export type Staff = {
  id: number;
  auth_user_id?: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
};
export const business = {
  app_name: 'Aero Group',
  organization: 'Aero Group of Companies',
  description: 'Karachi-based property developer with commercial, retail, and residential projects',
  website: 'https://aerogroupintl.com/',
  email: 'info@aerogroupintl.com',
  phone: '+92 21 36820082',
  mobile: '+92 333 0323318',
  address: 'D-99, Block-5, Federal B Area, Near Tahir Villas Chowrangi, Karachi, Pakistan',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  logo: '/brand/logo.png',
};
export type Business = typeof business;
export const id = z.coerce.number().int().positive();
export const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((v) => {
    const d = new Date(v + 'T00:00:00Z');
    return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === v;
  }, 'Enter a real date');
export const amount = z
  .union([
    z.string().regex(/^\d{1,12}(\.\d{1,2})?$/, 'Use an amount with at most two decimals'),
    z.number().finite().nonnegative().max(999999999999.99).multipleOf(0.01),
  ])
  .transform(String);
export const positiveAmount = amount.refine((v) => Number(v) > 0, 'Amount must be positive');
export const pagination = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
  q: z.string().max(150).default(''),
  sort: z.string().max(40).optional(),
  direction: z.enum(['asc', 'desc']).default('asc'),
});
export type Pagination = z.infer<typeof pagination>;
export const saleFilterSchema = z.object({
  status: z.enum(['pending', 'overdue', 'complete']).optional(),
  floor_id: id.optional(),
  type_id: id.optional(),
  officer_id: id.optional(),
  customer_id: id.optional(),
  q: z.string().max(150).optional(),
});
export type SaleFilters = z.infer<typeof saleFilterSchema>;
export type Page<T> = { items: T[]; total: number; page: number; pageSize: number };
export const applicationOptionalFields = [
  'postal_address',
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
] as const;
export const applicationDetailsSchema = z
  .object({
    father_husband_name: z.string().trim().max(160).optional(),
    nationality: z.string().trim().max(100).optional(),
    residential_address: z.string().trim().max(2000).optional(),
    postal_same_as_residential: z.boolean().optional(),
    values: z
      .partialRecord(z.enum(applicationOptionalFields), z.string().trim().max(2000))
      .optional(),
    not_applicable: z.array(z.enum(applicationOptionalFields)).optional(),
  })
  .strict();
export type ApplicationDetails = z.infer<typeof applicationDetailsSchema>;
export const applicationSaleSchema = z
  .object({
    place: z.string().trim().min(1).max(160).default('Karachi'),
    nominee_override: z
      .object({
        name: z.string().trim().min(2).max(160),
        cnic: z.string().regex(/^\d{5}-\d{7}-\d$/),
        relationship: z.string().trim().min(1).max(100),
      })
      .optional(),
  })
  .strict();
export const instrumentDetailsSchema = z
  .object({
    bank: z.string().trim().max(160).optional(),
    branch: z.string().trim().max(160).optional(),
    instrument_date: date.optional(),
    not_applicable: z.array(z.enum(['bank', 'branch', 'instrument_date'])).default([]),
    on_account_of: z.string().trim().min(1).max(300).optional(),
  })
  .strict();
export type InstrumentDetails = z.infer<typeof instrumentDetailsSchema>;
export type ApplicationChecklist = {
  complete: boolean;
  missing: {
    field: string;
    label: string;
    editor: 'customer' | 'inventory' | 'sale' | 'payment' | 'terms';
  }[];
};
export const customerSchema = z.object({
  application_details: applicationDetailsSchema.optional(),
  name: z.string().trim().min(2).max(160),
  cnic: z
    .string()
    .regex(/^\d{5}-\d{7}-\d$/, 'CNIC must look like 42101-1234567-1')
    .nullable()
    .optional(),
  phone: z.string().min(7).max(30).nullable().optional(),
  whatsapp: z.string().min(7).max(30).nullable().optional(),
  address: z.string().max(1000).nullable().optional(),
  email: z.string().email().max(254).nullable().optional(),
  type_id: id,
  opt_out: z.boolean().optional(),
});
export const receiptSchema = z
  .object({
    sale_id: id,
    instrument_details: instrumentDetailsSchema.optional(),
    amount: positiveAmount,
    mode: z.enum(['cash', 'bank', 'cheque', 'mom']),
    purpose: z.enum(['ordinary', 'extra']).default('ordinary'),
    expected_version: z.coerce.number().int().positive().optional(),
    preview_token: z.string().optional(),
    cheque_no: z.string().max(100).optional(),
    received_on: date.optional(),
    backdate_reason: z.string().trim().min(3).max(1000).optional(),
    public_note: z.string().max(2000).optional(),
  })
  .refine((v) => !['cheque', 'mom'].includes(v.mode) || !!v.cheque_no?.trim(), {
    message: 'A cheque or MoM reference is required',
    path: ['cheque_no'],
  });
export const followupSchema = z
  .object({
    sale_id: id,
    channel: z.enum(['call', 'visit', 'sms', 'whatsapp', 'note']),
    note: z.string().max(4000).optional(),
    outcome: z.string().trim().min(2).max(500),
    promise_date: date.optional(),
    promise_amount: positiveAmount.optional(),
  })
  .refine((v) => !v.promise_date || !!v.promise_amount, {
    message: 'A promise requires an amount',
    path: ['promise_amount'],
  });
export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) });
export const floorSchema = z.object({
  code: z.string().trim().min(1).max(5),
  name: z.string().trim().min(2).max(100),
  sort_order: z.coerce.number().int(),
});
export const typeSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().max(1000).nullable().optional(),
  grace_days: z.coerce.number().int().min(0).max(3650).nullable().optional(),
  late_fee_pct_month: z.coerce.number().min(0).max(100).nullable().optional(),
});
// Shop flags are always Yes or No; the percentages are set once for all shops.
const yesNoFlag = z.preprocess(
  (v) => (v === 'true' ? true : v === 'false' ? false : v),
  z.boolean().optional(),
);
export const shopSchema = z.object({
  dimensions: z.string().trim().max(160).nullable().optional(),
  is_road_facing: yesNoFlag,
  shop_no: z.string().trim().min(1).max(50),
  floor_id: id,
  area_sqft: positiveAmount,
  rate_per_sqft: amount,
  is_corner: yesNoFlag,
});
export const inviteSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().email().max(254),
  role: z.enum(roles),
});
export const businessSchema = z.object({
  organization: z.string().trim().min(2).max(150),
  description: z.string().max(500),
  website: z
    .string()
    .url()
    .refine((v) => new URL(v).protocol === 'https:', 'Use HTTPS'),
  email: z.string().email(),
  phone: z.string().max(40),
  mobile: z.string().max(40),
  address: z.string().max(1000),
});
export const canReceive = (role: Role) => ['admin', 'manager', 'accounts'].includes(role);
export const canManage = (role: Role) => ['admin', 'manager'].includes(role);
export const canSell = (role: Role) => ['admin', 'manager', 'officer'].includes(role);
const planValue = {
  amount: positiveAmount.optional(),
  percentage: z.coerce.number().positive().max(100).optional(),
};
const hasPlanValue = (v: { amount?: string; percentage?: number }) =>
  (v.amount !== undefined) !== (v.percentage !== undefined);
export const paymentGroupSchema = z
  .object({
    kind: z.enum(['monthly', 'quarterly', 'semiannual', 'possession', 'custom']),
    count: z.coerce.number().int().min(1).max(240),
    first_due: date,
    ...planValue,
  })
  .refine(hasPlanValue, 'Enter either a group amount or a percentage');
export const customPaymentSchema = z
  .object({ due_date: date, ...planValue })
  .refine(hasPlanValue, 'Enter either an amount or a percentage');
export const flexiblePlanSchema = z.object({
  booking_amount: amount.default('0'),
  groups: z.array(paymentGroupSchema).max(10).default([]),
  custom: z.array(customPaymentSchema).max(240).default([]),
});
export const bookingPaymentSchema = z
  .object({
    mode: z.enum(['cash', 'bank', 'cheque', 'mom']),
    reference: z.string().max(100).optional(),
    instrument_details: instrumentDetailsSchema.optional(),
    public_note: z.string().max(2000).optional(),
  })
  .strict()
  .refine(
    (v) => !['cheque', 'mom'].includes(v.mode) || !!v.reference?.trim(),
    'A cheque or MoM reference is required',
  );
export const simplePlanSchema = z
  .object({
    booking_amount: positiveAmount,
    period_months: z.coerce.number().int().min(1).max(240).default(12),
    larger_installments: z.enum(['none', 'quarterly', 'semiannual']).default('none'),
  })
  .strict();
const discountPercentage = z
  .union([z.number(), z.string().trim().min(1)])
  .transform(Number)
  .pipe(z.number().finite().min(0).max(100));
const stageSchema = z
  .object({ percentage: z.coerce.number().min(0).max(100), due_date: date.optional() })
  .strict();
export const recurringSharesSchema = z
  .object({
    monthly: z.coerce.number().positive(),
    quarterly: z.coerce.number().nonnegative(),
    semiannual: z.coerce.number().nonnegative(),
  })
  .strict();
export const stagedPlanSchema = z
  .object({
    booking_amount: positiveAmount,
    period_months: z.coerce.number().int().min(1).max(240).default(30),
    due_day: z.coerce.number().int().min(1).max(31).default(10),
    stages: z
      .object({
        allocation: stageSchema,
        confirmation: stageSchema,
        work_start: stageSchema.omit({ due_date: true }),
        possession: stageSchema,
      })
      .strict(),
    recurring: recurringSharesSchema,
  })
  .strict();
export type StagedPlan = z.infer<typeof stagedPlanSchema>;
export const specialPaymentSchema = z.object({ due_date: date, amount: positiveAmount }).strict();
export const specialPlanSchema = z
  .object({
    booking_amount: positiveAmount,
    payments: z.array(specialPaymentSchema).max(240),
  })
  .strict();
export type SpecialPayment = z.infer<typeof specialPaymentSchema>;
export type SpecialPlan = z.infer<typeof specialPlanSchema>;
export const isSpecialPlan = (plan: unknown): plan is SpecialPlan =>
  !!plan && typeof plan === 'object' && 'payments' in plan;
export const undatedLabel = (kind: string) =>
  kind === 'work_start' ? 'Awaiting work start' : 'No due date';
export const salePricingSchema = z
  .object({
    customer_id: id,
    shop_id: id,
    discount_pct: discountPercentage.optional(),
    additional_discount_amount: amount.default('0'),
    booking_date: date.optional(),
    historical_rate: positiveAmount.optional(),
    booking_amount: positiveAmount.optional(),
  })
  .strict();
export const flexibleSalePlanSchema = salePricingSchema
  .extend({
    plan: z.union([stagedPlanSchema, specialPlanSchema, simplePlanSchema]),
    application: applicationSaleSchema.optional(),
  })
  .strict();
export const flexibleSaleSchema = flexibleSalePlanSchema.extend({
  officer_id: id.optional(),
  payment: bookingPaymentSchema,
  preview_token: z.string().min(1),
  backdate_reason: z.string().trim().min(3).max(1000).optional(),
  public_notes: z.string().max(4000).optional(),
});
export const salePlanSchema = flexibleSalePlanSchema;
export const saleSchema = flexibleSaleSchema;
export const saleRevisionSchema = z
  .object({
    discount_pct: discountPercentage,
    additional_discount_amount: amount.optional(),
    plan: z
      .union([
        z.object({ mode: z.literal('keep') }).strict(),
        z
          .object({
            mode: z.literal('replace'),
            period_months: z.coerce.number().int().min(1).max(240),
            due_day: z.coerce.number().int().min(1).max(31),
            recurring: recurringSharesSchema,
          })
          .strict(),
        specialPlanSchema
          .omit({ booking_amount: true })
          .extend({ mode: z.literal('manual') })
          .strict(),
        simplePlanSchema
          .omit({ booking_amount: true })
          .extend({ mode: z.literal('replace') })
          .strict(),
      ])
      .default({ mode: 'keep' }),
    include_overdue: z.boolean().default(false),
    reason: z.string().trim().min(3).max(1000),
    expected_version: id,
    preview_token: z.string().optional(),
  })
  .strict();
export const paymentDecisionSchema = z.object({
  expected_version: id,
  preview_token: z.string().min(1),
});
export const paymentReversalSchema = paymentDecisionSchema.extend({
  reason: z.string().trim().min(3).max(1000),
  dates: z.array(customPaymentSchema).max(240).optional(),
});
export type FlexiblePlan = z.infer<typeof flexiblePlanSchema>;
export type SimplePlan = z.infer<typeof simplePlanSchema>;
export type ScheduleLine = {
  seq: number;
  kind: string;
  due_date: string | null;
  amount: string;
  paid_amount?: string;
  installment_id?: number;
  retired?: boolean;
};
export type FlexiblePreview = {
  application_checklist?: ApplicationChecklist;
  road_facing_amount?: string;
  road_facing_pct?: string;
  road_facing_direction?: string;
  percentage_discount_amount?: string;
  additional_discount_amount?: string;
  corner_premium_amount?: string;
  corner_premium_pct?: string;
  corner_classification?: boolean | null;
  remaining_balance?: string;
  discount_basis?: 'price' | 'booking';
  booking_gross?: string | null;
  booking_payable?: string | null;
  ordinary_installment?: string;
  larger_installment?: string;
  list_price: string;
  net_price: string;
  discount_pct: string;
  discount_amount: string;
  rate_per_sqft: string;
  policy_id: number | null;
  policy_source: string;
  schedule: ScheduleLine[];
  preview_token: string;
};
export type SaleVersion = {
  actor?: string | null;
  id: number;
  sale_id: number;
  version: number;
  actor_id: number | null;
  created_at: string;
  reason: string;
  source: string;
  price: Record<string, string>;
  schedule: ScheduleLine[];
};
export type RevisionPreview = {
  additional_discount_amount?: string;
  percentage_discount_amount?: string;
  corner_premium_amount?: string;
  expected_version: number;
  list_price: string;
  net_price: string;
  discount_pct: string;
  discount_amount: string;
  principal_received: string;
  protected_due: string;
  remaining: string;
  schedule: ScheduleLine[];
  preview_token: string;
};
export type FloorSales = {
  floor_id: number;
  floor: string;
  total: number;
  sold: number;
  booked: number;
  fully_paid: number;
  available: number;
  percentage_sold: string;
};
export function canEditCustomer(staff: Staff, creator: number | null, assigned: boolean) {
  return staff.role !== 'officer' || creator === staff.id || assigned;
}
export function businessDate(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
export function pageResult<T>(items: T[], total: number, p: Pagination): Page<T> {
  return { items, total, page: p.page, pageSize: p.pageSize };
}
export interface Customer {
  application_details?: ApplicationDetails;
  id: number;
  name: string;
  cnic: string | null;
  phone: string | null;
  whatsapp: string | null;
  address: string | null;
  email: string | null;
  type_id: number;
  customer_type: string;
  opt_out: boolean;
  created_by: number | null;
  can_edit?: boolean;
  created_at: string;
}
export interface Sale {
  application?: z.infer<typeof applicationSaleSchema>;
  road_facing_classification?: boolean | null;
  road_facing_direction?: string;
  road_facing_pct?: string;
  road_facing_amount?: string;
  discount_basis?: 'price' | 'booking';
  booking_gross?: string | null;
  additional_discount_amount?: string;
  percentage_discount_amount?: string;
  corner_premium_amount?: string;
  corner_premium_pct?: string;
  pricing_rate?: string;
  pricing_source?: string;
  public_notes?: string;
  staged_plan?: StagedPlan | SpecialPlan | null;
  earlier_unpaid?: string;
  month_unpaid?: string;
  due_this_month?: string;
  revision?: number;
  sale_id: number;
  customer_id: number;
  customer: string;
  customer_type: string;
  shop_id: number;
  shop_no: string;
  floor: string;
  floor_id: number;
  type_id: number;
  officer_id: number;
  officer: string;
  status: 'pending' | 'overdue' | 'complete';
  list_price: string;
  discount_pct: string;
  discount_amount: string;
  discount_policy_id: number | null;
  net_price: string;
  received: string;
  balance: string;
  overdue_amount: string;
  pending_amount: string;
  fee_due: string;
  next_due: string | null;
  max_days_late: number;
  grace_days: number;
  sold_on: string;
  completed_on: string | null;
  phone: string | null;
  opt_out: boolean;
}
export type RecordRow = Record<string, unknown>;
export interface Dashboard {
  totals: {
    earlier_unpaid?: string;
    month_unpaid?: string;
    due_this_month?: string;
    sales: number;
    sale_value: string;
    received: string;
    balance: string;
    overdue_amount: string;
    pending_amount: string;
    late_fees: string;
  };
  by_status: Partial<Record<Sale['status'], { count: number; amount: string }>>;
  by_floor: {
    floor: string;
    floor_id: number;
    complete: number;
    pending: number;
    overdue: number;
  }[];
  by_type: { type: string; type_id: number; complete: number; pending: number; overdue: number }[];
}
export interface RecoveryInsights {
  as_of: string;
  ageing: { label: string; amount: string; installments: number }[];
  upcoming: { starts_on: string; ends_on: string; amount: string; installments: number }[];
  collections: { month: string; amount: string }[];
}
export interface Schedule {
  installment_id: number;
  seq: number;
  kind: string;
  due_date: string | null;
  amount: string;
  paid_amount: string;
  unpaid: string;
  status: Sale['status'] | 'awaiting_work' | 'unscheduled';
  days_late: number;
  fee_due: string;
  fee_id: number | null;
  retired?: boolean;
}
export interface CurrentScheduleRow extends Schedule {
  sale_id: number;
  customer_id: number;
  shop_no: string;
  floor: string;
  revision: number;
}
export interface ScheduleTotals {
  scheduled: string;
  paid: string;
  remaining: string;
  fees: string;
}
export interface CustomerSchedule extends Page<CurrentScheduleRow> {
  customer: { id: number; name: string };
  sales: { sale_id: number; shop_no: string; floor: string; revision: number }[];
  totals: ScheduleTotals;
  as_of: string;
}
export function paymentLabel(row: {
  kind: string;
  seq: number;
  retired?: boolean;
  paid_amount?: string;
}) {
  const label = ['allocation', 'confirmation', 'work_start', 'possession'].includes(row.kind)
    ? (
        {
          allocation: 'Allocation',
          confirmation: 'Confirmation',
          work_start: 'Start of work',
          possession: 'Possession',
        } as Record<string, string>
      )[row.kind]
    : row.kind === 'booking'
      ? 'Booking'
      : row.kind === 'extra'
        ? 'Extra principal payment'
        : row.kind === 'unscheduled'
          ? 'Balance without schedule'
          : `Payment ${row.seq} · ${row.kind === 'installment' ? 'Monthly' : row.kind.charAt(0).toUpperCase() + row.kind.slice(1)}`;
  return (
    label +
    (row.retired
      ? Number(row.paid_amount || 0) > 0
        ? ' (retained paid history)'
        : ' (prior plan; fees remain)'
      : '')
  );
}
export interface Receipt {
  instrument_details?: InstrumentDetails;
  identity_snapshot?: Record<string, unknown>;
  confirmation_status?: string;
  purpose?: string;
  id: number;
  sale_id: number;
  customer?: string;
  shop_no?: string;
  received_on: string;
  amount: string;
  mode: string;
  cheque_no: string | null;
  cheque_status: string;
  is_reversed: boolean;
  reversal_reason: string | null;
  unallocated: string;
}
export interface Followup {
  id: number;
  sale_id: number;
  officer: string;
  channel: string;
  outcome: string;
  note: string | null;
  promise_date: string | null;
  promise_amount: string | null;
  promise_status: string;
  created_at: string;
}
export interface Reminder {
  id: number;
  sale_id: number;
  customer?: string;
  channel: string;
  reminder_date: string;
  message: string;
  status: string;
  error: string | null;
  attempts: number;
}
export interface SaleDetail {
  sale: Sale & { revision: number };
  schedule: Schedule[];
  schedule_totals?: ScheduleTotals;
  receipts: Page<Receipt>;
  followups: Page<Followup>;
  reminders: Page<Reminder>;
}
export interface Lookups {
  floors: { id: number; code: string; name: string; sort_order: number }[];
  types: {
    id: number;
    name: string;
    description: string | null;
    grace_days: number | null;
    late_fee_pct_month: string | null;
    tenant_discounted?: boolean;
  }[];
  officers: { id: number; name: string }[];
}

export type ConstructionImpact = {
  affected: { sale_id: number; shop_no: string; due_date: string; previous_version: number }[];
  effective_date: string;
  floor_id: number | null;
  shop_id: number | null;
  preview_token: string;
};
export type TermsVersion = {
  id: string;
  body: string;
  notes: string;
  review_flags: string;
  published: boolean;
  actor_id: number | null;
  created_at: string;
};
export type PacketReadiness = ApplicationChecklist & {
  snapshot_token: string;
  expected_version: number;
};
export type SaleCreated = { sale_id: number; receipt_id: number; document_id: number };
export type SaleDocumentMetadata = {
  template_version?: number;
  id: number;
  version: number;
  sale_revision: number;
  terms_id: number;
  created_at: string;
};
