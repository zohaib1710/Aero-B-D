import nodemailer from 'nodemailer';
import { fileURLToPath } from 'node:url';
import { business, type Business } from '@aero-group/contracts';
import { config } from '../../config.js';
import { HttpError } from '../../http.js';
export function escapeHtml(s: unknown) {
  return String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}
export function emailTemplate(message: string, profile: Business = business) {
  return `<!doctype html><html><body style="margin:0;background:#f4f7fa;font-family:Arial,sans-serif;color:#172a3a"><table role="presentation" style="max-width:600px;width:100%;margin:24px auto;background:white;border-radius:12px"><tr><td style="padding:28px;border-top:4px solid #005288"><img src="cid:aero-logo" alt="Aero Group" width="49" height="51"/><h1 style="font-size:24px;color:#005288">Aero Group</h1><p style="font-size:16px;line-height:1.7">${escapeHtml(message)}</p><hr style="border:0;border-top:1px solid #e1e7ed"/><p style="font-size:14px;line-height:1.7">${escapeHtml(profile.organization)}<br/>${escapeHtml(profile.phone)} · ${escapeHtml(profile.mobile)}<br/>${escapeHtml(profile.email)}<br/>${escapeHtml(profile.address)}<br/><a href="${escapeHtml(profile.website)}">${escapeHtml(profile.website)}</a></p><p style="font-size:13px;color:#526476">Please contact our team if you have already paid or wish to stop reminders.</p></td></tr></table></body></html>`;
}
export async function sendEmail(to: string, message: string, profile: Business) {
  if (config.ENABLE_EMAIL !== 'true')
    throw new HttpError(503, 'EMAIL_DISABLED', 'Email delivery is disabled');
  if (!config.SMTP_HOST || !config.SMTP_USER || !config.SMTP_PASSWORD || !config.SMTP_FROM)
    throw new HttpError(
      503,
      'SMTP_NOT_CONFIGURED',
      'Configure the authorized SMTP mailbox before enabling email',
    );
  const transporter = nodemailer.createTransport({
    host: config.SMTP_HOST,
    port: config.SMTP_PORT,
    secure: config.SMTP_PORT === 465,
    requireTLS: config.SMTP_PORT !== 465,
    auth: { user: config.SMTP_USER, pass: config.SMTP_PASSWORD },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
    tls: { rejectUnauthorized: true },
  });
  try {
    return await transporter.sendMail({
      from: { name: 'Aero Group', address: config.SMTP_FROM },
      to,
      replyTo: config.SMTP_REPLY_TO,
      subject: 'Aero Group · Payment reminder',
      text: `Aero Group\n\n${message}\n\n${profile.organization}\n${profile.phone}\n${profile.email}\n${profile.website}`,
      html: emailTemplate(message, profile),
      attachments: [
        {
          filename: 'logo.png',
          path: fileURLToPath(new URL('../../../../web/public/brand/logo.png', import.meta.url)),
          cid: 'aero-logo',
        },
      ],
    });
  } finally {
    transporter.close();
  }
}
