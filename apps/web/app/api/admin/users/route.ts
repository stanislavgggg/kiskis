import { adminUsersQuerySchema } from '@kiskis/shared';
import { api, json, parseQuery } from '@/server/http';
import { requireAdmin } from '@/server/session';
import { listUsers } from '@/server/services/admin/users';

export const dynamic = 'force-dynamic';

export const GET = api(async (ctx) => {
  await requireAdmin(ctx);
  return json(await listUsers(ctx.deps, parseQuery(ctx.req, adminUsersQuerySchema)));
});
