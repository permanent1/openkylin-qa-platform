import type { DefaultsInput, Environment, EnvironmentInput, ExecutionDefaults, Site, SiteInput } from '@openkylin/contracts';
import type { Database } from './database.js';
import { HttpError, one } from './database.js';

const siteColumns = `id, slug, name, facility_kind AS "facilityKind", owner, origin, enabled,
  health_path AS "healthPath", allowed_read_paths AS "allowedReadPaths", sla_ms AS "slaMs",
  rate_limit_per_sec AS "rateLimitPerSec", max_concurrent AS "maxConcurrent", revision,
  created_at AS "createdAt", updated_at AS "updatedAt"`;
const environmentColumns = `e.id, e.slug, e.name, e.kind, e.enabled, r.id AS "revisionId",
  e.revision, e.created_at AS "createdAt", e.updated_at AS "updatedAt",
  r.domain_template AS "domainTemplate", r.site_origins AS "siteOrigins", r.variables,
  r.credential_refs AS "credentialRefs", r.execution_defaults AS defaults, r.time_zone AS "timeZone"`;

type PageQuery = { cursor?: string; limit?: number; q?: string };

export function listPage<T>(rows: (T & { id: string })[], limit: number) {
  const data = rows.slice(0, limit);
  return { data, page: { nextCursor: rows.length > limit ? data[limit - 1].id : null } };
}

export async function listSites(db: Database, { cursor, limit = 25, q = '' }: PageQuery) {
  const { rows } = await db.query<Site>(`
    SELECT ${siteColumns} FROM sites
    WHERE ($1::uuid IS NULL OR id > $1) AND strpos(lower(name || ' ' || slug || ' ' || COALESCE(origin, '')), lower($2)) > 0
    ORDER BY id LIMIT $3
  `, [cursor ?? null, q, limit + 1]);
  return listPage(rows, limit);
}

export async function listEnvironments(db: Database, { cursor, limit = 25, q = '' }: PageQuery) {
  const { rows } = await db.query<Environment>(`
    SELECT ${environmentColumns} FROM environments e
    JOIN environment_revisions r ON r.id = e.current_revision_id
    WHERE ($1::uuid IS NULL OR e.id > $1) AND strpos(lower(e.name || ' ' || e.slug), lower($2)) > 0
    ORDER BY e.id LIMIT $3
  `, [cursor ?? null, q, limit + 1]);
  return listPage(rows, limit);
}

export function readSite(db: Database, id: string, lock = false) {
  return one<Site>(db, `SELECT ${siteColumns} FROM sites WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [id]);
}

export async function readEnvironment(db: Database, id: string, lock = false) {
  if (lock) await one(db, 'SELECT id FROM environments WHERE id = $1 FOR UPDATE', [id]);
  return one<Environment>(db, `
    SELECT ${environmentColumns} FROM environments e JOIN environment_revisions r ON r.id = e.current_revision_id
    WHERE e.id = $1
  `, [id]);
}

export function readDefaults(db: Database, lock = false) {
  return one<{ settings: DefaultsInput; revision: number; updatedAt: string }>(
    db, `SELECT settings, revision, updated_at AS "updatedAt" FROM execution_defaults WHERE id ${lock ? 'FOR UPDATE' : ''}`,
  ).then(({ settings, ...metadata }): ExecutionDefaults => ({ ...settings, ...metadata }));
}

function normalizeOrigin(value: string) {
  const url = URL.parse(value);
  if (!url || !/^https?:\/\//i.test(value) || !['https:', 'http:'].includes(url.protocol)
      || url.username || url.password || url.pathname !== '/' || url.search || url.hash || /[\\\s*{}]/.test(value)) {
    throw new HttpError(422, 'INVALID_ORIGIN', '来源须为完整的 HTTP／HTTPS origin，可包含端口');
  }
  return url.origin;
}

function siteValues(site: Omit<SiteInput, 'origin'> & { origin: string | null }) {
  return [
    site.slug, site.name.trim(), site.facilityKind.trim(), site.owner.trim(),
    site.origin === null ? null : normalizeOrigin(site.origin), site.enabled, site.healthPath,
    site.allowedReadPaths, site.slaMs, site.rateLimitPerSec, site.maxConcurrent,
  ];
}

export function createSite(db: Database, site: SiteInput) {
  return one<Site>(db, `
    INSERT INTO sites (slug, name, facility_kind, owner, origin, enabled, health_path, allowed_read_paths, sla_ms, rate_limit_per_sec, max_concurrent)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${siteColumns}
  `, siteValues(site));
}

export function updateSite(db: Database, site: Site) {
  return one<Site>(db, `
    UPDATE sites SET slug=$1, name=$2, facility_kind=$3, owner=$4, origin=$5, enabled=$6, health_path=$7,
      allowed_read_paths=$8, sla_ms=$9, rate_limit_per_sec=$10, max_concurrent=$11, revision=revision+1, updated_at=now()
    WHERE id=$12 RETURNING ${siteColumns}
  `, [...siteValues(site), site.id]);
}

function checkTimeouts(values: Partial<DefaultsInput>) {
  if (values.stepTimeoutMs !== undefined && values.runTimeoutMs !== undefined && values.stepTimeoutMs > values.runTimeoutMs) {
    throw new HttpError(422, 'INVALID_TIMEOUTS', '整次运行超时须大于或等于单步超时');
  }
}

async function appendEnvironmentRevision(db: Database, id: string, revision: number, value: EnvironmentInput) {
  if (value.domainTemplate) normalizeOrigin(value.domainTemplate.replaceAll('{id}', 'sample').replaceAll('*', 'wildcard'));
  try {
    new Intl.DateTimeFormat('en', { timeZone: value.timeZone });
  } catch {
    throw new HttpError(422, 'INVALID_TIME_ZONE', '请填写有效的 IANA 时区');
  }
  if (Object.keys(value.variables).some((key) => /PASSWORD|SECRET|TOKEN|PRIVATE_KEY|API_KEY|COOKIE|CREDENTIAL/.test(key))
      || Object.keys(value.variables).some((key) => Object.hasOwn(value.credentialRefs, key))) {
    throw new HttpError(422, 'SECRET_VARIABLE', '环境变量仅保存非秘密值，凭据请填写独立引用');
  }
  checkTimeouts({ ...await readDefaults(db), ...value.defaults });
  const origins = Object.fromEntries(Object.entries(value.siteOrigins).map(([siteId, origin]) => [siteId.toLowerCase(), normalizeOrigin(origin)]));
  const siteIds = Object.keys(origins);
  if (siteIds.length !== Object.keys(value.siteOrigins).length || (siteIds.length && (await db.query(
    'SELECT id FROM sites WHERE id = ANY($1::uuid[])', [siteIds],
  )).rowCount !== siteIds.length)) {
    throw new HttpError(422, 'INVALID_SITE_ORIGINS', '站点来源须对应现有且唯一的站点');
  }
  const created = await one<{ id: string }>(db, `
    INSERT INTO environment_revisions (environment_id, revision, domain_template, variables, site_origins, credential_refs, execution_defaults, time_zone)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id
  `, [id, revision, value.domainTemplate, value.variables, origins, value.credentialRefs, value.defaults, value.timeZone]);
  await db.query('UPDATE environments SET current_revision_id=$1 WHERE id=$2', [created.id, id]);
}

export async function createEnvironment(db: Database, value: EnvironmentInput) {
  const { id } = await one<{ id: string }>(db, `
    INSERT INTO environments (slug,name,kind,enabled) VALUES ($1,$2,$3,$4) RETURNING id
  `, [value.slug, value.name.trim(), value.kind, value.enabled]);
  await appendEnvironmentRevision(db, id, 1, value);
  return readEnvironment(db, id);
}

export async function updateEnvironment(db: Database, value: Environment) {
  const revision = value.revision + 1;
  await db.query('UPDATE environments SET slug=$2,name=$3,kind=$4,enabled=$5,revision=$6,updated_at=now() WHERE id=$1',
    [value.id, value.slug, value.name.trim(), value.kind, value.enabled, revision]);
  await appendEnvironmentRevision(db, value.id, revision, value);
  return readEnvironment(db, value.id);
}

export async function updateDefaults(db: Database, { revision: _revision, updatedAt: _updatedAt, ...values }: ExecutionDefaults) {
  checkTimeouts(values);
  await db.query('UPDATE execution_defaults SET settings=$1, revision=revision+1, updated_at=now() WHERE id', [values]);
  return readDefaults(db);
}
