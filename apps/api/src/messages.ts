// Database rules are written for developers; these are the staff-facing wordings.
const rewrites: [RegExp, string][] = [
  [/^Financial history cannot|immutable/i, 'Saved financial records cannot be changed.'],
  [/^Sale changed/, 'Someone else changed this sale. Refresh the page and check it again.'],
  [/^Shop is not available/, 'This shop is no longer available. Choose another shop.'],
  [/^Shop .*not found|^Choose an existing shop/, 'Choose a shop from the list.'],
  [/^Sale pricing identity/, 'This sale’s details do not match. Refresh the page and try again.'],
  [
    /^The total discount must be less/,
    'The total discount must be less than the booking amount. Reduce the discount or raise the booking.',
  ],
  [
    /^Price cannot cover|^Net price cannot be less/,
    'The new price is too low. It must cover what the customer has already paid and what is already due.',
  ],
  [
    /^Combined discounts/,
    'The total discount is more than the property price. Reduce the discount.',
  ],
  [
    /^Booking (must be positive|cannot exceed)/,
    'The booking amount must be more than zero and not more than the final price.',
  ],
  [
    /^Booking and fixed stages/,
    'The booking and stage payments add up to more than the final price. Lower the percentages.',
  ],
  [/^Extra payment exceeds/, 'This extra payment is more than the amount still to be paid later.'],
  [
    /^Only confirmed, unreversed|^Payment already allocated|^Receipt .* already/,
    'This payment has already been processed. Refresh the page to see its current status.',
  ],
  [/^Invalid payment method/, 'Choose a payment method from the list.'],
  [/^A tenant discount|^Tenant discount/, 'Tenant discounts are fixed and cannot be changed.'],
];
export function businessMessage(message: string): string {
  const found = rewrites.find(([pattern]) => pattern.test(message));
  if (found) return found[1];
  // Show money and dates readably, and finish the sentence.
  const text = message.replace(/\b(\d{4,})\.(\d{2})\b/g, (_, whole, paisa) => {
    const grouped = Number(whole).toLocaleString('en-US');
    return `PKR ${grouped}${paisa === '00' ? '' : '.' + paisa}`;
  });
  return /[.?!]$/.test(text) ? text : text + '.';
}
