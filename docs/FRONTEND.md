# Shared form design

The dashboard is the visual reference for Aero Group's form controls. Use `Input`, `NativeSelect` and `Textarea` from `apps/web/src/components/ui`; use `Field` for labels, hints and validation messages, and `SearchBox` for labelled searches. `DynamicForm` already uses these controls. Native selects retain browser keyboard and mobile selection behavior.

`styles.css` owns the shared control height (40px), radius (8px), label size, theme colors, dropdown arrow and interaction states. Do not restyle inputs through page-specific selectors or add raw text inputs/selects in feature screens. Textareas grow vertically; read-only, disabled and invalid fields have distinct shared states. Native date pickers and checkboxes retain their appropriate browser behavior. Required controls display a visual asterisk without changing their accessible names.

Keep labels above controls and hints/errors immediately below them. Use the `filterbar` layout for bottom-aligned, wrapping filter fields. Search fields inside sale/payment forms fill the available panel width. On phones, filter fields stack and control text uses 16px to avoid browser input zoom. Give multiple searches on the same screen distinct visible labels.

Run the development server and open `/components` to review examples: text, numeric and date fields, dropdowns, long options, notes, read-only values, disabled controls, errors and a filter toolbar. The showcase is excluded from production routing. Review light and dark themes, keyboard focus, and 390/768/1280/1536px layouts when changing shared controls.

Browser checks in `tests/browser/form-controls.spec.ts` compare dropdown appearance across Dashboard, New Sale and Payments, verify toolbar alignment, keyboard filtering, visible focus and accessibility, and capture payment-screen baselines. Existing sale/revision tests cover validation failures, preserved values, pending previews, confirmation and conditional references.
