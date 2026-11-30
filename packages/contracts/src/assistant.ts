import { z } from 'zod';
const positive = z.number().int().positive();
export const assistantContext = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('dashboard'),
      floor_id: positive.optional(),
      type_id: positive.optional(),
      status: z.enum(['overdue', 'pending', 'complete']).optional(),
      q: z.string().max(150).optional(),
    })
    .strict(),
  z.object({ kind: z.literal('customer'), id: positive }).strict(),
  z.object({ kind: z.literal('sale'), id: positive }).strict(),
]);
export const assistantMessage = z
  .object({
    requestId: z.uuid(),
    message: z.string().trim().min(1).max(4000),
    context: assistantContext.optional(),
  })
  .strict();
export type AssistantContext = z.infer<typeof assistantContext>;
export const assistantSource = z.object({
  id: z.string(),
  label: z.string(),
  href: z.string().regex(/^\/(customers\/\d+|sales\/\d+|about|\?[^\s]*)?$/),
});
export const assistantFact = z.object({
  label: z.string(),
  value: z.string(),
  money: z.boolean(),
  sourceId: z.string(),
});
export type AssistantSource = z.infer<typeof assistantSource>;
export type AssistantFact = z.infer<typeof assistantFact>;
export const assistantEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('progress'), message: z.string() }),
  z.object({ type: z.literal('delta'), text: z.string() }),
  z.object({
    type: z.literal('done'),
    sources: z.array(assistantSource),
    facts: z.array(assistantFact),
    retrievedAt: z.string(),
    scope: z.string(),
    remaining: z.number(),
  }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
    requestId: z.string(),
  }),
]);
export type AssistantEvent = z.infer<typeof assistantEvent>;
export type AssistantAvailability = {
  available: boolean;
  dailyLimit: number;
  remaining: number;
  reason?: string;
};
