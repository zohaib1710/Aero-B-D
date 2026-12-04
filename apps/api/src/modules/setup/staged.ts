import { packetPreview, issuePacket } from '../documents/packets.js';
import { Router } from 'express';
import { z } from 'zod';
import { date, id, pagination, applicationSaleSchema } from '@aero-group/contracts';
import { endpoint, requireRoles, HttpError } from '../../http.js';
import { query, financialLock } from '../../db.js';
import { command, fingerprint, checkPreview } from '../sales/commands.js';
import { assertAccess } from '../sales/repository.js';
const router = Router();
const work = z
  .object({
    floor_id: id.optional(),
    shop_id: id.optional(),
    effective_date: date,
    reason: z.string().trim().min(3).max(1000),
    correction: z.boolean().default(false),
    preview_token: z.string().optional(),
  })
  .strict()
  .refine((v) => !!v.floor_id !== !!v.shop_id, 'Choose either a floor or a shop');
async function workPreview(input: z.infer<typeof work>) {
  await financialLock();
  await query('SAVEPOINT construction_preview');
  try {
    const result = (
      await query('SELECT fn_work_started($1,$2,$3::date,$4,$5) result', [
        input.floor_id ?? null,
        input.shop_id ?? null,
        input.effective_date,
        input.reason,
        input.correction,
      ])
    ).rows[0].result;
    return {
      ...result,
      preview_token: fingerprint({ result, reason: input.reason, correction: input.correction }),
    };
  } finally {
    await query('ROLLBACK TO SAVEPOINT construction_preview');
    await query('RELEASE SAVEPOINT construction_preview');
  }
}
router.post(
  '/construction/preview',
  requireRoles('admin'),
  endpoint((req) => workPreview(work.parse(req.body))),
);
router.post(
  '/construction/events',
  requireRoles('admin'),
  endpoint(async (req) => {
    const p = work.parse(req.body);
    return command(req.staff, req.get('Idempotency-Key'), 'construction/events', p, async () => {
      const preview = await workPreview(p);
      checkPreview(preview.preview_token, p.preview_token);
      return (
        await query('SELECT fn_work_started($1,$2,$3::date,$4,$5) result', [
          p.floor_id ?? null,
          p.shop_id ?? null,
          p.effective_date,
          p.reason,
          p.correction,
        ])
      ).rows[0].result;
    });
  }, 201),
);
router.get(
  '/construction/events',
  requireRoles('admin', 'manager'),
  endpoint(async (req) => {
    const p = pagination.parse(req.query);
    return {
      items: (
        await query(
          'SELECT e.*,u.name actor,f.name floor,s.shop_no FROM construction_events e JOIN users u ON u.id=e.actor_id LEFT JOIN floors f ON f.id=e.floor_id LEFT JOIN shops s ON s.id=e.shop_id ORDER BY e.id DESC LIMIT $1 OFFSET $2',
          [p.pageSize, (p.page - 1) * p.pageSize],
        )
      ).rows,
      total: (await query('SELECT count(*)::int n FROM construction_events')).rows[0].n,
      page: p.page,
      pageSize: p.pageSize,
    };
  }),
);
router.get(
  '/terms',
  endpoint(async () => ({
    published:
      (
        await query(
          'SELECT id,body,notes,created_at FROM terms_versions WHERE published ORDER BY id DESC LIMIT 1',
        )
      ).rows[0] ?? null,
  })),
);
router.get(
  '/terms/versions',
  requireRoles('admin'),
  endpoint(async (req) => {
    const p = pagination.parse(req.query);
    return {
      items: (
        await query(
          'SELECT t.*,u.name actor FROM terms_versions t LEFT JOIN users u ON u.id=t.actor_id ORDER BY t.id DESC LIMIT $1 OFFSET $2',
          [p.pageSize, (p.page - 1) * p.pageSize],
        )
      ).rows,
      total: (await query('SELECT count(*)::int n FROM terms_versions')).rows[0].n,
      page: p.page,
      pageSize: p.pageSize,
    };
  }),
);
router.post(
  '/terms/versions',
  requireRoles('admin'),
  endpoint(async (req) => {
    const p = z
      .object({
        body: z.string().trim().min(20).max(40000),
        notes: z.string().max(4000).default(''),
        review_flags: z.string().max(4000).default(''),
        published: z.boolean().default(false),
        expected_version: z.coerce.number().int().nonnegative(),
      })
      .strict()
      .parse(req.body);
    return command(req.staff, req.get('Idempotency-Key'), 'terms/versions', p, async () => {
      const last = (await query('SELECT id FROM terms_versions ORDER BY id DESC LIMIT 1')).rows[0];
      if (Number(last?.id ?? 0) !== p.expected_version)
        throw new HttpError(409, 'STALE_VERSION', 'Terms changed; refresh before saving');
      if (p.published && (p.review_flags.trim() || /\[REVIEW/i.test(p.body + ' ' + p.notes)))
        throw new HttpError(
          400,
          'TERMS_REVIEW_REQUIRED',
          'Finish every item marked for review before publishing.',
        );
      return (
        await query(
          'INSERT INTO terms_versions(body,notes,review_flags,published,actor_id) VALUES($1,$2,$3,$4,$5) RETURNING *',
          [p.body, p.notes, p.review_flags, p.published, req.staff.id],
        )
      ).rows[0];
    });
  }, 201),
);
router.post(
  '/sales/:id/notes',
  requireRoles('admin', 'manager', 'officer'),
  endpoint(async (req) => {
    const sale = id.parse(req.params.id);
    await assertAccess(req.staff, sale);
    const p = z
      .object({
        public_notes: z.string().max(4000),
        reason: z.string().trim().min(3).max(1000),
        expected_version: id,
      })
      .strict()
      .parse(req.body);
    return command(req.staff, req.get('Idempotency-Key'), `sales/${sale}/notes`, p, async () => {
      const changed = await query(
        "UPDATE sales SET public_notes=$2,revision=revision+1 WHERE id=$1 AND revision=$3 AND status<>'cancelled' RETURNING revision",
        [sale, p.public_notes, p.expected_version],
      );
      if (!changed.rowCount)
        throw new HttpError(
          409,
          'STALE_VERSION',
          'This sale was changed or cancelled. Refresh the page and try again.',
        );
      await query("SELECT fn_snapshot_sale($1,$2,'notes')", [sale, p.reason]);
      return changed.rows[0];
    });
  }),
);
router.post(
  '/sales/:id/application',
  requireRoles('admin', 'manager', 'officer'),
  endpoint(async (req) => {
    const sale = id.parse(req.params.id);
    await assertAccess(req.staff, sale);
    const p = z
      .object({
        application: applicationSaleSchema,
        expected_version: id,
        reason: z.string().trim().min(3).max(1000),
      })
      .strict()
      .parse(req.body);
    return command(
      req.staff,
      req.get('Idempotency-Key'),
      `sales/${sale}/application`,
      p,
      async () => {
        const changed = await query(
          "UPDATE sales SET application=$2::jsonb,revision=revision+1 WHERE id=$1 AND revision=$3 AND status<>'cancelled' RETURNING revision",
          [sale, JSON.stringify(p.application), p.expected_version],
        );
        if (!changed.rowCount)
          throw new HttpError(
            409,
            'STALE_VERSION',
            'This sale was changed or cancelled. Refresh the page and try again.',
          );
        await query("SELECT fn_snapshot_sale($1,$2,'application')", [sale, p.reason]);
        return changed.rows[0];
      },
    );
  }),
);
router.get(
  '/sales/:id/documents/readiness',
  endpoint((req) => packetPreview(req.staff, id.parse(req.params.id))),
);
router.post(
  '/sales/:id/documents',
  requireRoles('admin', 'manager', 'officer'),
  endpoint(async (req) => {
    const sale = id.parse(req.params.id);
    const p = z
      .object({ expected_version: id, snapshot_token: z.string().min(1) })
      .strict()
      .parse(req.body);
    return command(req.staff, req.get('Idempotency-Key'), `sales/${sale}/documents`, p, () =>
      issuePacket(req.staff, sale, p.expected_version, p.snapshot_token),
    );
  }, 201),
);
router.get(
  '/sales/:id/documents',
  endpoint(async (req) => {
    const sale = id.parse(req.params.id);
    await assertAccess(req.staff, sale);
    const p = pagination.parse(req.query);
    return {
      items: (
        await query(
          'SELECT id,version,sale_revision,terms_id,created_at,template_version FROM sale_documents WHERE sale_id=$1 ORDER BY version DESC LIMIT $2 OFFSET $3',
          [sale, p.pageSize, (p.page - 1) * p.pageSize],
        )
      ).rows,
      total: (await query('SELECT count(*)::int n FROM sale_documents WHERE sale_id=$1', [sale]))
        .rows[0].n,
      page: p.page,
      pageSize: p.pageSize,
    };
  }),
);
export default router;
