import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { DynamicForm } from './forms';
import { z } from 'zod';
import { Loading, ErrorState, useAction } from './shared';

type Settings = {
  corner_premium_pct: string;
  road_facing_direction: string;
  road_facing_pct: string;
};
export function ShopPricing() {
  const q = useQuery({
    queryKey: ['shop-pricing'],
    queryFn: () => api<Settings>('/document-pricing-settings'),
  });
  const save = useAction(
    (body: unknown) => api('/document-pricing-settings', { method: 'PUT', body }),
    'Shop pricing updated',
  );
  return (
    <section className="panel mb-5 space-y-4" aria-label="Corner and road-facing pricing">
      <h2>Corner and road-facing pricing</h2>
      <p className="muted text-sm">
        These percentages apply to every shop marked “Yes”, for new sales only. They round to the
        nearest 0.5%.
      </p>
      {q.isPending ? (
        <Loading />
      ) : q.error ? (
        <ErrorState error={q.error} />
      ) : (
        <DynamicForm
          schema={z.object({
            corner_premium_pct: z.coerce.number().min(0).max(100),
            road_facing_direction: z.enum(['premium', 'discount']),
            road_facing_pct: z.coerce.number().min(0).max(100),
          })}
          fields={[
            {
              name: 'corner_premium_pct',
              label: 'Corner shop extra charge (%)',
              type: 'number',
              step: '0.5',
              wide: true,
            },
            {
              name: 'road_facing_direction',
              label: 'Road facing: add or reduce',
              type: 'select',
              options: [
                { value: 'premium', label: 'Extra charge' },
                { value: 'discount', label: 'Discount' },
              ],
            },
            { name: 'road_facing_pct', label: 'Road facing (%)', type: 'number', step: '0.5' },
          ]}
          defaults={{
            ...q.data,
            corner_premium_pct: String(Number(q.data.corner_premium_pct)),
            road_facing_pct: String(Number(q.data.road_facing_pct)),
          }}
          onSubmit={(data) => save.mutateAsync(data)}
        />
      )}
    </section>
  );
}
