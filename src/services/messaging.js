// SMS and WhatsApp sending. These are STUBS that only log the message.
// To go live, replace each function body with a call to your provider:
//   - SMS: your SMS gateway's HTTP API
//   - WhatsApp: the WhatsApp Business Platform (business-initiated messages normally
//     need pre-approved templates, so map the reminder text to a template).
async function send(channel, to, text) {
  if (!to) throw new Error('Customer has no number for this channel');
  console.log(`[${channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} stub] to ${to}: ${text}`);
  return { ok: true };
}
module.exports = { send };
