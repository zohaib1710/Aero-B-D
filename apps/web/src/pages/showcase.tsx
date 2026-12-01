import { useState } from 'react';
import { PageHeader, Status, Money, Empty, Field, SearchBox } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
export default function Showcase() {
  const [search, setSearch] = useState('');
  return (
    <>
      <PageHeader
        title="Component showcase"
        description="Development-only visual reference for Aero Group components."
      />
      <div className="panel space-y-6">
        <div className="flex gap-3 flex-wrap">
          <Button>Primary action</Button>
          <Button variant="outline">Secondary</Button>
          <Button variant="destructive">Destructive</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="flex gap-3 flex-wrap">
          {['complete', 'pending', 'overdue', 'simulated', 'failed', 'uncertain'].map((v) => (
            <Status key={v} value={v} />
          ))}
        </div>
        <Money value="1234567.89" />
        <section aria-label="Form controls" className="space-y-5">
          <h2>Shared form controls</h2>
          <p className="muted text-sm">
            Required fields are marked *. Use Tab to review focus states.
          </p>
          <div className="form-grid">
            <Field label="Customer name" hint="Use the customer's name as recorded.">
              <Input required placeholder="Enter customer name" />
            </Field>
            <Field label="Payment method">
              <NativeSelect defaultValue="cash">
                <option value="cash">Cash</option>
                <option value="bank">Bank transfer</option>
                <option value="cheque">Cheque</option>
                <option value="mom">MoM</option>
              </NativeSelect>
            </Field>
            <Field label="Amount (PKR)">
              <Input type="number" min="0.01" step="0.01" defaultValue="450000" />
            </Field>
            <Field label="Payment date">
              <Input type="date" defaultValue="2026-12-01" />
            </Field>
            <Field label="Fixed discount (%)" hint="This value cannot be edited.">
              <Input readOnly value="30" />
            </Field>
            <Field label="Unavailable selection">
              <NativeSelect disabled defaultValue="">
                <option value="">No available shops</option>
              </NativeSelect>
            </Field>
            <Field label="Booking amount" error="Enter a positive booking amount.">
              <Input type="number" aria-invalid="true" defaultValue="-1" />
            </Field>
            <Field label="Selection error" error="Choose an available shop.">
              <NativeSelect aria-invalid="true" defaultValue="">
                <option value="">Choose a shop…</option>
              </NativeSelect>
            </Field>
            <Field label="Notes" hint="Add a short explanation.">
              <Textarea rows={3} placeholder="Enter notes" />
            </Field>
            <Field label="Long selection">
              <NativeSelect defaultValue="long">
                <option value="long">
                  Lower Ground · Shop LG-123 · A customer with a long company name
                </option>
              </NativeSelect>
            </Field>
          </div>
          <div className="filterbar">
            <label className="field">
              <span>Status</span>
              <NativeSelect>
                <option>All statuses</option>
                <option>Pending</option>
              </NativeSelect>
            </label>
            <SearchBox value={search} onChange={setSearch} placeholder="Search customer or shop…" />
          </div>
        </section>
        <Empty />
      </div>
    </>
  );
}
