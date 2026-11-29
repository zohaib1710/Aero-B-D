import { Router } from 'express';
import { z } from 'zod';
import {
  business,
  businessSchema,
  id,
  inviteSchema,
  pagination,
  roles,
} from '@aero-group/contracts';
import { query, transaction } from '../../db.js';
import { endpoint, handler, requireRoles, HttpError } from '../../http.js';
import { adminClient } from '../../auth.js';
import { config } from '../../config.js';
const router = Router();
router.get(
  '/business',
  endpoint(async () => ({
    ...business,
    ...(
      await query(
        'SELECT organization,description,website,email,phone,mobile,address FROM business_profile WHERE id',
      )
    ).rows[0],
  })),
);
router.patch(
  '/business',
  requireRoles('admin'),
  endpoint(async (req) => {
    const b = businessSchema.parse(req.body);
    await query(
      'UPDATE business_profile SET organization=$1,description=$2,website=$3,email=$4,phone=$5,mobile=$6,address=$7,updated_at=now() WHERE id',
      [b.organization, b.description, b.website, b.email, b.phone, b.mobile, b.address],
    );
    return { ...business, ...b };
  }),
);
router.get(
  '/staff',
  requireRoles('admin'),
  endpoint(async (req) => {
    const p = pagination.parse(req.query);
    const items = (
      await query(
        'SELECT id,name,email,role,active,auth_user_id IS NOT NULL invited FROM users WHERE name ILIKE $1 OR email ILIKE $1 ORDER BY name,id LIMIT $2 OFFSET $3',
        [`%${p.q}%`, p.pageSize, (p.page - 1) * p.pageSize],
      )
    ).rows;
    const total = (
      await query('SELECT count(*)::int total FROM users WHERE name ILIKE $1 OR email ILIKE $1', [
        `%${p.q}%`,
      ])
    ).rows[0].total;
    return { items, total, page: p.page, pageSize: p.pageSize };
  }),
);
router.post(
  '/staff/invite',
  requireRoles('admin'),
  handler(async (req, res) => {
    const b = inviteSchema.parse(req.body);
    const existing = (
      await query('SELECT id,auth_user_id FROM app.users WHERE lower(email)=lower($1)', [b.email])
    ).rows[0];
    if (existing?.auth_user_id)
      throw new HttpError(409, 'ALREADY_INVITED', 'This staff account is already linked');
    const client = adminClient();
    const invited = await client.auth.admin.inviteUserByEmail(b.email, {
      redirectTo: new URL('/api/v1/auth/confirm', config.APP_URL).href,
    });
    if (invited.error || !invited.data.user)
      throw new HttpError(
        502,
        'INVITE_FAILED',
        'Invitation could not be sent. Check email configuration.',
      );
    try {
      const user = await transaction(
        req.staff.id,
        async () =>
          (
            await query(
              existing
                ? 'UPDATE app.users SET auth_user_id=$1,active=true WHERE id=$2 AND auth_user_id IS NULL RETURNING id,name,email,role,active'
                : 'INSERT INTO app.users(auth_user_id,name,email,role,active) VALUES($1,$2,$3,$4,true) RETURNING id,name,email,role,active',
              existing
                ? [invited.data.user.id, existing.id]
                : [invited.data.user.id, b.name, b.email, b.role],
            )
          ).rows[0],
      );
      if (!user)
        throw new HttpError(
          409,
          'ALREADY_INVITED',
          'This staff account was linked by another request',
        );
      res.status(201).json(user);
    } catch (e) {
      await client.auth.admin.deleteUser(invited.data.user.id);
      throw e;
    }
  }),
);
router.patch(
  '/staff/:id',
  requireRoles('admin'),
  endpoint(async (req) => {
    const target = id.parse(req.params.id);
    const d = z.object({ role: z.enum(roles), active: z.boolean() }).parse(req.body);
    await query('SELECT pg_advisory_xact_lock(16003)');
    if (target === req.staff.id && (!d.active || d.role !== 'admin'))
      throw new HttpError(
        400,
        'SELF_CHANGE',
        'Another administrator must change your role or deactivate you',
      );
    const existing = (
      await query('SELECT id,role,active FROM users WHERE id=$1 FOR UPDATE', [target])
    ).rows[0];
    if (!existing) throw new HttpError(404, 'NOT_FOUND', 'Staff account not found');
    if (
      existing.role === 'admin' &&
      existing.active &&
      (!d.active || d.role !== 'admin') &&
      (await query("SELECT count(*)::int n FROM users WHERE role='admin' AND active")).rows[0].n <=
        1
    )
      throw new HttpError(400, 'LAST_ADMIN', 'Keep at least one active administrator');
    return (
      await query(
        'UPDATE users SET role=$2,active=$3 WHERE id=$1 RETURNING id,name,email,role,active',
        [target, d.role, d.active],
      )
    ).rows[0];
  }),
);
router.get(
  '/operations',
  requireRoles('admin', 'manager'),
  endpoint(async () => ({
    jobs: (await query('SELECT * FROM job_runs ORDER BY id DESC LIMIT 20')).rows,
    emailEnabled: config.ENABLE_EMAIL === 'true',
    jobsEnabled: config.ENABLE_JOBS === 'true',
  })),
);
export default router;
