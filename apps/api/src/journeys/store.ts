import type { Me, DslSource, Journey, JourneyDraft, JourneyInput, JourneyVersion, PublishInput, VersionDiff } from '@openkylin/contracts';
import type { CompiledPlan, JourneyListEntry } from '@openkylin/contracts';
import { listPage, readDefaults, readEnvironment } from '../catalog/assets.js';
import type { Database } from '../catalog/database.js';
import { checkRevision, HttpError, one } from '../catalog/database.js';
import { compileJourney, sha256, stableJson } from './compiler.js';
import type { CompileSite } from './compiler.js';

const journeyFields = (prefix = '') => `${prefix}id, ${prefix}slug, ${prefix}name, ${prefix}persona, ${prefix}enabled, ${prefix}revision,
  ${prefix}current_version_id AS "currentVersionId", ${prefix}updated_at AS "updatedAt"`;
const journeyColumns = journeyFields();
const versionColumns = `id, journey_id AS "journeyId", version, schema_version AS "schemaVersion", source, format,
  source_sha256 AS "sourceSha256", semantic_sha256 AS "semanticSha256",
  author, notes, compiled_plan->'steps' AS steps, published_at AS "publishedAt"`;
const draftColumns = `journey_id AS "journeyId", source, format, base_version_id AS "baseVersionId", revision, updated_at AS "updatedAt"`;

export function readJourney(db: Database, id: string, lock: boolean | 'share' = false) {
  return one<Journey>(db, `SELECT ${journeyColumns} FROM journeys WHERE id=$1 AND deleted_at IS NULL ${lock === 'share' ? 'FOR SHARE' : lock ? 'FOR UPDATE' : ''}`, [id]);
}

export async function deleteJourney(db: Database, id: string, revision: number) {
  const journey = await readJourney(db, id, true);
  checkRevision(revision, journey.revision);
  const { rows: [usage] } = await db.query<{ busy: boolean; monitored: boolean; scheduled: boolean; gated: boolean }>(`SELECT
    EXISTS(SELECT 1 FROM runs WHERE journey_id=$1 AND status IN ('PENDING','QUEUED','RUNNING')) AS busy,
    EXISTS(SELECT 1 FROM monitor_policies p JOIN journey_versions v ON v.id=p.journey_version_id
      WHERE v.journey_id=$1 AND p.enabled AND p.deleted_at IS NULL) AS monitored,
    EXISTS(SELECT 1 FROM run_schedules s CROSS JOIN LATERAL jsonb_array_elements(s.template->'journeys') item
      JOIN journey_versions v ON v.id=(item->>'journeyVersionId')::uuid
      WHERE s.enabled AND v.journey_id=$1) AS scheduled,
    EXISTS(SELECT 1 FROM gate_rules g JOIN gate_rule_versions v ON v.rule_id=g.id AND v.version=g.current_version
      WHERE v.policy->>'enabled'='true' AND jsonb_exists(v.policy->'requiredJourneyIds',$1::text)) AS gated`, [id]);
  if (usage.busy || usage.monitored || usage.scheduled || usage.gated) throw new HttpError(409, 'JOURNEY_IN_USE', '请先结束运行、暂停关联调度，并移除启用门禁对此旅程的引用');
  return one<{ id: string; revision: number; deletedAt: string }>(db, `UPDATE journeys SET deleted_at=now(),enabled=false,
    revision=revision+1,updated_at=now() WHERE id=$1 RETURNING id,revision,deleted_at AS "deletedAt"`, [id]);
}

export async function listJourneys(db: Database, { cursor, limit = 25, q = '', persona, siteId, enabled }: {
  cursor?: string; limit?: number; q?: string; persona?: string; siteId?: string; enabled?: boolean;
}, includeRunStatus = false) {
  const { rows } = await db.query<JourneyListEntry>(`
    SELECT ${journeyFields('j.')}, v.version AS "currentVersion", jsonb_array_length(v.compiled_plan->'steps') AS "stepCount",
      v.compiled_plan->>'environmentId' AS "validationEnvironmentId",
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'slug',s.slug,'origin',v.compiled_plan->'sitePolicies'->s.id::text->>'origin')
        ORDER BY route.position, target.position)
        FROM jsonb_array_elements(v.compiled_plan->'steps') WITH ORDINALITY AS route(step,position)
        CROSS JOIN LATERAL (VALUES (route.step->>'siteId',1),(route.step->>'destinationSiteId',2)) AS target(id,position)
        JOIN sites s ON s.id=target.id::uuid), '[]') AS "siteChain",
      ${includeRunStatus ? `(SELECT jsonb_build_object('id',r.id,'status',r.status,
          'qualityWarning',r.status='PASSED' AND EXISTS (SELECT 1 FROM run_variants rv JOIN variant_review_quality qv ON qv.variant_id=rv.id
            WHERE rv.run_id=r.id AND qv.quality='WARN'),
          'qualityBlock',r.status='PASSED' AND EXISTS (SELECT 1 FROM run_variants rv JOIN variant_review_quality qv ON qv.variant_id=rv.id
            WHERE rv.run_id=r.id AND qv.quality='BLOCK'))
        FROM runs r WHERE r.journey_id=j.id AND r.journey_version_id=j.current_version_id AND r.deleted_at IS NULL
        ORDER BY r.created_at DESC,r.id DESC LIMIT 1)` : 'NULL'} AS "latestRun"
    FROM journeys j LEFT JOIN journey_versions v ON v.id=j.current_version_id
    WHERE j.deleted_at IS NULL AND ($1::uuid IS NULL OR j.id > $1)
      AND strpos(lower(j.name || ' ' || j.slug), lower($2)) > 0
      AND ($3::text IS NULL OR j.persona=$3) AND ($4::boolean IS NULL OR j.enabled=$4)
      AND ($5::text IS NULL OR jsonb_exists(v.compiled_plan->'sitePolicies', $5))
    ORDER BY j.id LIMIT $6
  `, [cursor ?? null, q, persona ?? null, enabled ?? null, siteId ?? null, limit + 1]);
  return listPage(rows, limit);
}

export function createJourney(db: Database, input: JourneyInput) {
  return one<Journey>(db, `INSERT INTO journeys (slug,name,persona) VALUES ($1,$2,$3) RETURNING ${journeyColumns}`,
    [input.slug, input.name.trim(), input.persona.trim()]);
}

export function updateJourney(db: Database, journey: Journey) {
  return one<Journey>(db, `UPDATE journeys SET name=$2,persona=$3,enabled=$4,revision=revision+1,updated_at=now()
    WHERE id=$1 RETURNING ${journeyColumns}`, [journey.id, journey.name.trim(), journey.persona.trim(), journey.enabled]);
}

export function readVersion(db: Database, journeyId: string, versionId: string) {
  return one<JourneyVersion>(db, `SELECT ${versionColumns} FROM journey_versions WHERE journey_id=$1 AND id=$2`, [journeyId, versionId]);
}

export function findVersion(db: Database, versionId: string) {
  return one<JourneyVersion>(db, `SELECT ${versionColumns} FROM journey_versions WHERE id=$1`, [versionId]);
}

export async function listVersions(db: Database, journeyId: string, cursor?: string, limit = 25) {
  await readJourney(db, journeyId);
  const { rows } = await db.query<JourneyVersion>(`
    SELECT ${versionColumns} FROM journey_versions WHERE journey_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3
  `, [journeyId, cursor ?? null, limit + 1]);
  return listPage(rows, limit);
}

export async function compareVersions(db: Database, journeyId: string, from: string, to: string): Promise<VersionDiff> {
  const [first, second] = await Promise.all([readVersion(db, journeyId, from), readVersion(db, journeyId, to)]);
  const canonical = ({ line: _line, ...step }: JourneyVersion['steps'][number]) => stableJson(step);
  const firstSteps = new Map(first.steps.map((step) => [step.id, canonical(step)]));
  const secondSteps = new Map(second.steps.map((step) => [step.id, canonical(step)]));
  return {
    from: { version: first.version, source: first.source }, to: { version: second.version, source: second.source },
    added: [...secondSteps.keys()].filter((id) => !firstSteps.has(id)),
    removed: [...firstSteps.keys()].filter((id) => !secondSteps.has(id)),
    changed: [...secondSteps.keys()].filter((id) => firstSteps.has(id) && firstSteps.get(id) !== secondSteps.get(id)),
  };
}

export async function findDraft(db: Database, id: string) {
  const { rows } = await db.query<JourneyDraft>(`SELECT ${draftColumns} FROM journey_drafts WHERE journey_id=$1`, [id]);
  return rows[0];
}

export async function saveDraft(db: Database, journey: Journey, actor: Me, input: DslSource & { baseVersionId?: string | null }) {
  if (input.baseVersionId) await readVersion(db, journey.id, input.baseVersionId);
  return one<JourneyDraft>(db, `
    INSERT INTO journey_drafts (journey_id,base_version_id,source,format,author_id)
    VALUES ($1,$2,$3,$4,$5)
    ON CONFLICT (journey_id) DO UPDATE SET base_version_id=excluded.base_version_id,source=excluded.source,
      format=excluded.format,author_id=excluded.author_id,revision=journey_drafts.revision+1,updated_at=now()
    RETURNING ${draftColumns}
  `, [journey.id, input.baseVersionId ?? null, input.source, input.format, actor.id]);
}

export async function compileForEnvironment(db: Database, source: DslSource, journey: Pick<Journey, 'slug'>,
  environmentId: string, fixtureOrigins: readonly string[], execution: {
    overrides?: Partial<CompiledPlan['executionOptions']>; viewport?: CompiledPlan['viewport'];
  } = {}) {
  const environment = await readEnvironment(db, environmentId);
  const defaults = await readDefaults(db);
  const { rows: sites } = await db.query<CompileSite>(`
    SELECT id, slug, enabled, allowed_read_paths AS "allowedReadPaths", rate_limit_per_sec AS "rateLimitPerSec"
    FROM sites WHERE id=ANY($1::uuid[])
  `, [Object.keys(environment.siteOrigins)]);
  return { environment, ...compileJourney(source, journey.slug, { environment, defaults, sites, fixtureOrigins, ...execution }) };
}

export async function publishVersion(db: Database, journey: Journey, actor: Pick<Me, 'id' | 'displayName'>, input: PublishInput, origins: readonly string[]) {
  const { validation, plan } = await compileForEnvironment(db, input, journey, input.validationEnvironmentId, origins);
  if (!validation.valid || !plan) throw new HttpError(422, 'DSL_INVALID', '旅程校验失败', validation.diagnostics);
  const version = await one<JourneyVersion>(db, `
    INSERT INTO journey_versions (journey_id,version,schema_version,source,format,source_sha256,semantic_sha256,compiled_plan,author_id,author,notes)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING ${versionColumns}
  `, [journey.id, input.version, input.schemaVersion, input.source, input.format, sha256(input.source),
    validation.compiledSummary.planHash, plan, actor.id, actor.displayName, input.notes ?? '']);
  await db.query('UPDATE journeys SET current_version_id=$2,revision=revision+1,updated_at=now() WHERE id=$1', [journey.id, version.id]);
  return version;
}
