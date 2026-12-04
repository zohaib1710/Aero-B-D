import {
  applicationOptionalFields,
  type ApplicationDetails,
  type InstrumentDetails,
  type ApplicationChecklist,
} from '@aero-group/contracts';
import { Field } from './shared';
import { Input } from './ui/input';
import { Link } from 'react-router-dom';

const label = (value: string) => value.replaceAll('_', ' ').replace(/^./, (s) => s.toUpperCase());
export function ApplicationParticulars({
  value,
  onChange,
}: {
  value: ApplicationDetails;
  onChange: (v: ApplicationDetails) => void;
}) {
  return (
    <section className="space-y-5">
      <h3>Application particulars</h3>
      <p className="muted text-sm">
        Profiles may be saved partially. Complete these details before creating a sale.
      </p>
      <div className="form-grid">
        {(['father_husband_name', 'nationality', 'residential_address'] as const).map((field) => (
          <Field
            key={field}
            label={field === 'father_husband_name' ? 'Father’s / husband’s name' : label(field)}
          >
            <Input
              maxLength={
                field === 'nationality' ? 100 : field === 'father_husband_name' ? 160 : 2000
              }
              value={value[field] || ''}
              onChange={(e) => onChange({ ...value, [field]: e.target.value })}
            />
          </Field>
        ))}
      </div>
      <label className="flex gap-2 items-center">
        <input
          type="checkbox"
          checked={!!value.postal_same_as_residential}
          onChange={(e) =>
            onChange({
              ...value,
              postal_same_as_residential: e.target.checked,
              values: {
                ...value.values,
                postal_address: e.target.checked ? undefined : value.values?.postal_address,
              },
              not_applicable: value.not_applicable?.filter((k) => k !== 'postal_address'),
            })
          }
        />
        Postal address is the same as residential address
      </label>
      {['Contact and postal details', 'Overseas particulars', 'Nominee', 'Employment'].map(
        (group, index) => (
          <fieldset key={group} className="space-y-3">
            <legend className="font-semibold mb-3">{group}</legend>
            <div className="form-grid">
              {applicationOptionalFields
                .filter(
                  (field) =>
                    field !== 'email' &&
                    (index === 0
                      ? ['postal_address', 'office_phone', 'residential_phone'].includes(field)
                      : index === 1
                        ? field.startsWith('overseas_')
                        : index === 2
                          ? field.startsWith('nominee_')
                          : ['occupation', 'company_name', 'designation'].includes(field)),
                )
                .map((field) => {
                  const na = !!value.not_applicable?.includes(field),
                    same = field === 'postal_address' && value.postal_same_as_residential;
                  return (
                    <div key={field}>
                      <Field label={label(field)}>
                        <Input
                          maxLength={2000}
                          disabled={na || same}
                          value={
                            same ? value.residential_address || '' : value.values?.[field] || ''
                          }
                          onChange={(e) =>
                            onChange({
                              ...value,
                              values: { ...value.values, [field]: e.target.value },
                            })
                          }
                        />
                      </Field>
                      <label className="flex items-center gap-2 text-sm mt-2">
                        <input
                          type="checkbox"
                          disabled={same}
                          checked={na}
                          onChange={(e) =>
                            onChange({
                              ...value,
                              values: {
                                ...value.values,
                                [field]: e.target.checked ? undefined : value.values?.[field],
                              },
                              not_applicable: e.target.checked
                                ? [...(value.not_applicable || []), field]
                                : value.not_applicable?.filter((k) => k !== field),
                            })
                          }
                        />
                        Not applicable
                      </label>
                    </div>
                  );
                })}
            </div>
          </fieldset>
        ),
      )}
      <label className="flex gap-2 items-center text-sm">
        <input
          type="checkbox"
          checked={!!value.not_applicable?.includes('email')}
          onChange={(e) =>
            onChange({
              ...value,
              not_applicable: e.target.checked
                ? [...(value.not_applicable || []), 'email']
                : value.not_applicable?.filter((k) => k !== 'email'),
            })
          }
        />
        Email not applicable (leave email address blank)
      </label>
    </section>
  );
}
export function InstrumentFields({
  mode,
  value,
  onChange,
}: {
  mode: string;
  value: InstrumentDetails;
  onChange: (v: InstrumentDetails) => void;
}) {
  return (
    <section className="space-y-4">
      <Field label="On account of">
        <Input
          maxLength={300}
          value={value.on_account_of || ''}
          onChange={(e) => onChange({ ...value, on_account_of: e.target.value })}
        />
      </Field>
      {mode !== 'cash' && (
        <div className="form-grid">
          {(['bank', 'branch', 'instrument_date'] as const).map((field) => {
            const na = value.not_applicable.includes(field);
            return (
              <div key={field}>
                <Field label={label(field)}>
                  <Input
                    type={field === 'instrument_date' ? 'date' : 'text'}
                    disabled={na}
                    value={value[field] || ''}
                    onChange={(e) => onChange({ ...value, [field]: e.target.value })}
                  />
                </Field>
                <label className="flex gap-2 items-center text-sm mt-2">
                  <input
                    type="checkbox"
                    checked={na}
                    onChange={(e) =>
                      onChange({
                        ...value,
                        [field]: e.target.checked ? undefined : value[field],
                        not_applicable: e.target.checked
                          ? [...value.not_applicable, field]
                          : value.not_applicable.filter((k) => k !== field),
                      })
                    }
                  />
                  Not applicable
                </label>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
export function CompletenessChecklist({
  checklist,
  customer,
}: {
  checklist?: ApplicationChecklist;
  customer: number | string;
}) {
  if (!checklist) return null;
  return (
    <section className="notice notice-text space-y-3" aria-live="polite">
      <h3>{checklist.complete ? 'Application details complete' : 'Complete before saving'}</h3>
      <ul className="list-disc space-y-1 pl-5">
        {checklist.missing.map((item) => (
          <li key={item.field} className="text-sm">
            <span>{item.label}</span>
            {item.editor === 'customer' && (
              <>
                {' '}
                —{' '}
                <Link
                  className="record-link"
                  to={`/customers/${customer}`}
                  target="_blank"
                  rel="noopener"
                >
                  Edit profile
                </Link>
              </>
            )}
            {item.editor === 'inventory' && (
              <>
                {' '}
                —{' '}
                <Link className="record-link" to="/administration" target="_blank" rel="noopener">
                  Ask authorized staff to update inventory
                </Link>
              </>
            )}
          </li>
        ))}
      </ul>
      {!checklist.complete && (
        <p className="text-xs muted">
          Open the editor in another tab, then return here. Your sale entries stay in this form. Ask
          authorized staff if you cannot edit the missing details.
        </p>
      )}
    </section>
  );
}
