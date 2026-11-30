import { randomUUID } from 'node:crypto';
import type { Staff } from '@aero-group/contracts';
import { query, transaction } from '../../db.js';
import { config } from '../../config.js';
import { HttpError } from '../../http.js';
import { scopeFingerprint } from './tools.js';
import type { Message } from './provider.js';
export const IDLE_MS = 30 * 60 * 1000;
type Conversation = {
  owner: number;
  fingerprint: string;
  lastActive: number;
  turns: number;
  history: Message[];
  requests: Set<string>;
  busy: boolean;
  abort?: AbortController;
};
const conversations = new Map<string, Conversation>();
const cleaner = setInterval(() => {
  for (const [id, c] of conversations)
    if (Date.now() - c.lastActive > IDLE_MS) {
      c.abort?.abort();
      conversations.delete(id);
    }
}, 60000);
cleaner.unref();
export const enabled = () => config.ENABLE_AI === 'true' && !!config.GROQ_API_KEY?.trim();
export async function remaining(staff: Staff) {
  const row = (
    await query(
      "SELECT questions FROM app.ai_usage WHERE staff_id=$1 AND business_date=(now() AT TIME ZONE 'Asia/Karachi')::date",
      [staff.id],
    )
  ).rows[0];
  return Math.max(0, config.AI_DAILY_REQUEST_LIMIT - (row?.questions || 0));
}
export async function createConversation(staff: Staff) {
  if (!enabled())
    throw new HttpError(503, 'AI_DISABLED', 'Aero Assistant has not been enabled yet.');
  const fingerprint = await scopeFingerprint(staff);
  // Bound memory independently of database rate limits.
  const own = [...conversations.entries()].filter(([, c]) => c.owner === staff.id);
  if (own.length >= 3) {
    const oldest = own
      .filter(([, c]) => !c.busy)
      .sort((a, b) => a[1].lastActive - b[1].lastActive)[0];
    if (!oldest) throw new HttpError(429, 'AI_BUSY', 'Close an active conversation first.');
    conversations.delete(oldest[0]);
  }
  if (conversations.size >= 500)
    throw new HttpError(503, 'AI_BUSY', 'The assistant is busy. Please try later.');
  const id = randomUUID();
  conversations.set(id, {
    owner: staff.id,
    fingerprint,
    lastActive: Date.now(),
    turns: 0,
    history: [],
    requests: new Set(),
    busy: false,
  });
  return { id };
}
export function clearConversation(staff: Staff, id: string) {
  const c = conversations.get(id);
  if (c?.owner === staff.id) {
    c.abort?.abort();
    conversations.delete(id);
  }
}
export function clearStaffConversations(staffId: number) {
  for (const [id, c] of conversations)
    if (c.owner === staffId) {
      c.abort?.abort();
      conversations.delete(id);
    }
}
export async function getConversation(staff: Staff, id: string) {
  const c = conversations.get(id);
  if (!c || c.owner !== staff.id || Date.now() - c.lastActive > IDLE_MS) {
    if (c?.owner === staff.id) clearConversation(staff, id);
    throw new HttpError(410, 'AI_SESSION_EXPIRED', 'This conversation expired. Start a new chat.');
  }
  if (c.fingerprint !== (await scopeFingerprint(staff))) {
    clearConversation(staff, id);
    throw new HttpError(409, 'AI_ACCESS_CHANGED', 'Your record access changed. Start a new chat.');
  }
  return c;
}
export async function assertScope(staff: Staff, fingerprint: string) {
  if ((await scopeFingerprint(staff)) !== fingerprint) {
    clearStaffConversations(staff.id);
    throw new HttpError(409, 'AI_ACCESS_CHANGED', 'Your record access changed. Start a new chat.');
  }
}
export async function reserve(staff: Staff, lease: string) {
  return transaction(staff.id, async () => {
    // A staff-row lock also serializes requests crossing the Karachi midnight boundary.
    await query('SELECT id FROM app.users WHERE id=$1 FOR UPDATE', [staff.id]);
    const active = (
      await query('SELECT 1 FROM app.ai_usage WHERE staff_id=$1 AND lease_until>now() LIMIT 1', [
        staff.id,
      ])
    ).rows[0];
    if (active) throw new HttpError(429, 'AI_BUSY', 'You already have an answer in progress.');
    await query(
      "INSERT INTO app.ai_usage(staff_id,business_date) VALUES($1,(now() AT TIME ZONE 'Asia/Karachi')::date) ON CONFLICT DO NOTHING",
      [staff.id],
    );
    const row = (
      await query(
        `UPDATE app.ai_usage SET questions=questions+1,
      minute_questions=CASE WHEN minute_start=date_trunc('minute',now()) THEN minute_questions+1 ELSE 1 END,
      minute_start=date_trunc('minute',now()),lease_id=$2,lease_until=now()+interval '65 seconds'
      WHERE staff_id=$1 AND business_date=(now() AT TIME ZONE 'Asia/Karachi')::date AND questions<$3
      AND (minute_start<>date_trunc('minute',now()) OR minute_questions<$4) RETURNING questions`,
        [staff.id, lease, config.AI_DAILY_REQUEST_LIMIT, config.AI_REQUESTS_PER_MINUTE],
      )
    ).rows[0];
    if (!row)
      throw new HttpError(
        429,
        'AI_USAGE_LIMIT',
        'Your minute or daily assistant allowance has been reached.',
      );
    return Math.max(0, config.AI_DAILY_REQUEST_LIMIT - row.questions);
  });
}
export async function release(staff: Staff, lease: string, refund = false) {
  await query(
    `UPDATE app.ai_usage SET lease_id=NULL,lease_until=NULL,questions=GREATEST(0,questions-$3),minute_questions=GREATEST(0,minute_questions-$3) WHERE staff_id=$1 AND lease_id=$2`,
    [staff.id, lease, refund ? 1 : 0],
  );
}
