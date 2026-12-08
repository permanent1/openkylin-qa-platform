import { Type } from '@sinclair/typebox';
import type { Static } from '@sinclair/typebox';
import type { FastifyInstance } from 'fastify';
import { API_V1_PREFIX, dataResponse, idSchema, runnerArchitectures } from '@openkylin/contracts';
import type { Dashboard, DashboardFilter, DashboardRunner } from '@openkylin/contracts';
import { LocalAuth } from '../catalog/auth.js';
import { HttpError, one } from '../catalog/database.js';
import type { Database } from '../catalog/database.js';
import type { CatalogOptions } from '../catalog/routes.js';

const filterProperties = {
  period: Type.Optional(Type.Union([Type.Literal('24h'), Type.Literal('7d'), Type.Literal('14d'), Type.Literal('30d')])),
  from: Type.Optional(Type.String({ format: 'date-time' })),
  to: Type.Optional(Type.String({ format: 'date-time' })),
  granularity: Type.Optional(Type.Union([Type.Literal('hour'), Type.Literal('day')])),
  timeZone: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  environmentId: Type.Optional(idSchema),
  runnerArch: Type.Optional(Type.Union(runnerArchitectures.map((arch) => Type.Literal(arch)))),
  q: Type.Optional(Type.String({ maxLength: 100 })),
  recentSiteId: Type.Optional(idSchema),
};
const filterQuery = Type.Object(filterProperties, { additionalProperties: false });
const weeklyQuery = Type.Object({ ...filterProperties, format: Type.Optional(Type.Literal('json')) }, { additionalProperties: false });
const resource = dataResponse(Type.Unknown());
const day = 86400000;

function normalize(query: Static<typeof filterQuery>, now = Date.now()): DashboardFilter {
  if ((query.from === undefined) !== (query.to === undefined) || (query.from && query.period)) {
    throw new HttpError(422, 'DASHBOARD_RANGE_INVALID', '请选择预设区间，或提供完整的起止时间');
  }
  const period = query.period ?? '7d';
  const start = query.from ? Date.parse(query.from) : now - ({ '24h': 1, '7d': 7, '14d': 14, '30d': 30 }[period] * day);
  const end = query.to ? Date.parse(query.to) : now;
  const span = end - start;
  const granularity = query.granularity ?? (span <= day ? 'hour' : 'day');
  if (!(span > 0 && span <= 31 * day) || (granularity === 'hour' && span > 7 * day)) {
    throw new HttpError(422, 'DASHBOARD_RANGE_INVALID', '日期区间最长 31 天，小时聚合最长 7 天');
  }
  const timeZone = query.timeZone ?? 'Asia/Shanghai';
  try {
    if (!/^[\w+-]+(?:\/[\w+-]+)*$/.test(timeZone)) throw new Error('Invalid time zone');
    new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions();
  } catch {
    throw new HttpError(422, 'DASHBOARD_TIME_ZONE_INVALID', '请输入有效的 IANA 时区，如 Asia/Shanghai');
  }
  return {
    from: new Date(start).toISOString(), to: new Date(end).toISOString(), granularity, timeZone,
    environmentId: query.environmentId ?? null, runnerArch: query.runnerArch ?? null, q: query.q?.trim() ?? '',
    recentSiteId: query.recentSiteId ?? null,
  };
}

// Build the summary, trend, site matrix and recent runs in one database snapshot.
const dashboardSql = String.raw`
  WITH eligible_samples AS MATERIALIZED (
    SELECT v.id, v.run_id, v.status, v.started_at, v.finished_at, r.finished_at AS run_finished_at, r.status AS run_status,
      r.created_at, r.environment_id, r.journey_id, r.journey_name, r.environment_name, r.plan->'sitePolicies' AS policies,
      b.trigger_type, (b.ci_context->>'pullRequestNumber')::int AS pull_request_number,
      v.browser, v.runner_arch, r.duration_ms AS run_duration_ms,
      COALESCE(q.quality,'UNKNOWN') AS quality, COALESCE(q.categories,ARRAY[]::text[]) AS categories,
      CASE WHEN v.started_at IS NOT NULL AND v.finished_at IS NOT NULL
        THEN GREATEST(0, EXTRACT(EPOCH FROM (v.finished_at - v.started_at)) * 1000) END AS duration_ms
    FROM runs r JOIN run_variants v ON v.run_id=r.id JOIN run_batches b ON b.id=r.batch_id
    LEFT JOIN variant_review_quality q ON q.variant_id=v.id
    WHERE r.deleted_at IS NULL AND r.created_at < $2::timestamptz
      AND ($4::uuid IS NULL OR r.environment_id=$4)
      AND ($5::text IS NULL OR v.runner_arch=$5)
      AND ($6::text='' OR strpos(lower(r.journey_name || ' ' || r.id || ' ' || r.batch_id || ' ' || r.journey_id),lower($6)) > 0
        OR EXISTS (
          SELECT 1 FROM jsonb_each(r.plan->'sitePolicies') policy
          LEFT JOIN sites s ON s.id::text=policy.key
          WHERE strpos(lower(concat_ws(' ', s.name,s.slug,s.facility_kind,s.origin,policy.value->>'origin')),lower($6)) > 0
        ))
  ), matching_samples AS MATERIALIZED (
    SELECT * FROM eligible_samples WHERE created_at >= LEAST($1::timestamptz,$2::timestamptz - interval '24 hours')
  ), samples AS MATERIALIZED (
    SELECT * FROM matching_samples WHERE created_at >= $1::timestamptz
  ), determined AS MATERIALIZED (
    SELECT *, status='PASSED' AND quality='PASS' AS is_pass,
      date_trunc($7::text,created_at,$3::text) AS bucket
    FROM samples WHERE status IN ('PASSED','FAILED','TIMED_OUT')
  ), summary AS (
    SELECT count(*) AS sample_count, count(*) FILTER(WHERE is_pass) AS passed,
      round(100.0 * count(*) FILTER(WHERE is_pass) / NULLIF(count(*),0),2) AS pass_rate,
      round(avg(duration_ms)) AS avg_duration, count(duration_ms) AS duration_count,
      count(*) FILTER(WHERE quality IN ('WARN','BLOCK')) AS alerts,
      jsonb_build_object('LINK', count(*) FILTER(WHERE categories @> ARRAY['LINK']),
        'DOM', count(*) FILTER(WHERE categories @> ARRAY['DOM']),
        'A11Y', count(*) FILTER(WHERE categories @> ARRAY['A11Y']),
        'VISUAL', count(*) FILTER(WHERE categories @> ARRAY['VISUAL'])) AS categories
    FROM determined
  ), buckets AS (
    SELECT tick FROM generate_series(date_trunc($7::text,$1::timestamptz,$3::text),
      date_trunc($7::text,$2::timestamptz - interval '1 microsecond',$3::text),
      ('1 ' || $7)::interval,$3::text) series(tick)
    UNION SELECT bucket FROM determined
  ), trend AS (
    SELECT b.tick AS at, count(d.id) AS sample_count, count(*) FILTER(WHERE d.is_pass) AS passed,
      round(100.0 * count(*) FILTER(WHERE d.is_pass) / NULLIF(count(d.id),0),2) AS pass_rate,
      round(avg(d.duration_ms)) AS avg_duration, count(d.duration_ms) AS duration_count,
      jsonb_build_object('LINK', count(*) FILTER(WHERE d.categories @> ARRAY['LINK']),
        'DOM', count(*) FILTER(WHERE d.categories @> ARRAY['DOM']),
        'A11Y', count(*) FILTER(WHERE d.categories @> ARRAY['A11Y']),
        'VISUAL', count(*) FILTER(WHERE d.categories @> ARRAY['VISUAL'])) AS categories
    FROM buckets b LEFT JOIN determined d ON d.bucket=b.tick
    GROUP BY b.tick
  ), observed_steps AS (
    SELECT s.id, d.run_id, target.site_id, s.status, COALESCE(a.finished_at,d.finished_at,d.run_finished_at,d.created_at) AS checked_at,
      s.reason, s.final_url, e.rules, response.avg_response,
      review.has_alert AS has_warning
    FROM determined d JOIN step_runs s ON s.variant_id=d.id
    JOIN step_review_quality review ON review.step_run_id=s.id AND review.variant_id=s.variant_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN s.step->>'action'='clickNavigation'
        AND (s.status='PASSED' OR s.reason IN ('NAVIGATION_TIMEOUT','NETWORK_ERROR','UNEXPECTED_URL','REDIRECT_DENIED','NON_HTML_DENIED')
          OR s.reason LIKE 'HTTP_%')
        THEN s.step->>'destinationSiteId' ELSE s.step->>'siteId' END AS site_id
    ) target
    LEFT JOIN LATERAL (
      SELECT sa.attempt_no,sa.finished_at FROM step_attempts sa WHERE sa.step_run_id=s.id ORDER BY sa.attempt_no DESC LIMIT 1
    ) a ON true
    LEFT JOIN attempt_evidence e ON e.step_run_id=s.id AND e.attempt_no=a.attempt_no
    LEFT JOIN LATERAL (
      SELECT avg((event->>'durationMs')::numeric) AS avg_response FROM jsonb_array_elements(e.network) event
      WHERE event->>'method'='GET' AND event->>'status' IS NOT NULL
        AND strpos(event->>'url',(d.policies->(target.site_id)->>'origin') || '/')=1
    ) response ON true
    WHERE s.status IN ('PASSED','FAILED','TIMED_OUT')
  ), site_metrics AS (
    SELECT site_id, count(*) AS sample_count, count(*) FILTER(WHERE status<>'PASSED') AS failed_count,
      count(*) FILTER(WHERE status='PASSED' AND has_warning) AS warning_count,
      round(avg(avg_response)) AS avg_response
    FROM observed_steps GROUP BY site_id
  ), latest_site_run AS (
    SELECT DISTINCT ON (site_id) site_id,run_id
    FROM observed_steps ORDER BY site_id,checked_at DESC,id DESC
  ), latest_site_check AS (
    SELECT o.site_id,o.run_id,CASE WHEN bool_or(o.status<>'PASSED') THEN 'FAILED' ELSE 'PASSED' END AS status,
      max(o.checked_at) AS checked_at, min(o.reason) AS reason,bool_or(o.has_warning) AS has_warning,
      max(o.avg_response) AS avg_response
    FROM observed_steps o JOIN latest_site_run latest USING (site_id,run_id)
    GROUP BY o.site_id,o.run_id
  ), latest_site_rules AS (
    SELECT o.site_id,
      CASE WHEN bool_or(rule->>'rule'='LINK' AND rule->>'status'<>'NOT_CAPTURED') THEN
        count(DISTINCT (o.final_url, finding->>'code', finding->>'target')) FILTER (
          WHERE rule->>'rule'='LINK' AND rule->>'status' IN ('WARN','FAIL') AND finding->>'code'<>'LINKS_SKIPPED') END AS link_issues,
      CASE WHEN bool_or(rule->>'rule'='A11Y' AND rule->>'status'<>'NOT_CAPTURED') THEN
        count(DISTINCT (o.final_url, finding->>'code', finding->>'target')) FILTER (
          WHERE rule->>'rule'='A11Y' AND rule->>'status' IN ('WARN','FAIL') AND finding IS NOT NULL) END AS a11y_issues
    FROM observed_steps o JOIN latest_site_run latest USING (site_id,run_id)
    LEFT JOIN LATERAL jsonb_array_elements(o.rules) rule ON true
    LEFT JOIN LATERAL jsonb_array_elements(rule->'findings') finding ON true
    GROUP BY o.site_id
  ), site_matrix AS (
    SELECT s.id,s.name,s.slug,COALESCE(er.site_origins->>s.id::text,s.origin) AS origin,
      s.facility_kind AS "facilityKind",
      CASE WHEN c.checked_at IS NULL THEN 'UNOBSERVED' WHEN c.status<>'PASSED' THEN 'FAILED'
        WHEN c.has_warning OR c.avg_response>s.sla_ms THEN 'DEGRADED' ELSE 'HEALTHY' END AS status,
      COALESCE(m.sample_count,0) AS "sampleCount",COALESCE(m.failed_count,0) AS "failedCount",
      COALESCE(m.warning_count,0) AS "warningCount",
      round(100.0 * (m.sample_count-m.failed_count)/NULLIF(m.sample_count,0),2) AS "availabilityRate",
      issues.link_issues AS "linkIssueCount",issues.a11y_issues AS "a11yIssueCount",
      c.checked_at AS "checkedAt",m.avg_response AS "avgResponseMs",
      CASE WHEN c.reason IS NOT NULL THEN c.reason WHEN c.has_warning THEN '最新采集存在检测告警'
        WHEN c.avg_response>s.sla_ms THEN '最新请求超过站点响应目标' END AS "failureSummary",
      c.run_id AS "latestRunId"
    FROM sites s
    LEFT JOIN environments env ON env.id=$4
    LEFT JOIN environment_revisions er ON er.id=env.current_revision_id
    LEFT JOIN site_metrics m ON m.site_id=s.id::text
    LEFT JOIN latest_site_check c ON c.site_id=s.id::text
    LEFT JOIN latest_site_rules issues ON issues.site_id=s.id::text
    WHERE (s.enabled OR m.site_id IS NOT NULL) AND ($4 IS NULL OR er.site_origins ? s.id::text OR m.site_id IS NOT NULL)
  ), latest_journey_runs AS MATERIALIZED (
    SELECT DISTINCT ON (d.journey_id,d.environment_id) d.journey_id,d.environment_id,d.run_id
    FROM eligible_samples d JOIN journeys j ON j.id=d.journey_id AND j.enabled
    WHERE d.run_status IN ('PASSED','FAILED','TIMED_OUT') AND d.run_finished_at IS NOT NULL
    ORDER BY d.journey_id,d.environment_id,d.created_at DESC,d.run_id DESC
  ), current_samples AS MATERIALIZED (
    SELECT d.*,d.status='PASSED' AND d.run_status='PASSED' AND d.quality='PASS' AS is_pass FROM eligible_samples d
    JOIN latest_journey_runs latest USING(journey_id,environment_id,run_id)
  ), current_runs AS (
    SELECT journey_id,environment_id,run_id,bool_and(is_pass AND run_status='PASSED') AS healthy,
      bool_or(quality IN ('WARN','BLOCK') OR status IN ('FAILED','TIMED_OUT') OR run_status IN ('FAILED','TIMED_OUT')) AS has_alert,
      bool_or(categories @> ARRAY['LINK']) AS link_alert,bool_or(categories @> ARRAY['DOM']) AS dom_alert,
      bool_or(categories @> ARRAY['A11Y']) AS a11y_alert,bool_or(categories @> ARRAY['VISUAL']) AS visual_alert
    FROM current_samples GROUP BY journey_id,environment_id,run_id
  ), current_health AS (
    SELECT jsonb_build_object('journeyCount',count(*),'healthyCount',count(*) FILTER(WHERE healthy),
      'alertCount',count(*) FILTER(WHERE has_alert),
      'passRate',round(100.0*count(*) FILTER(WHERE healthy)/NULLIF(count(*),0),2),
      'runIds',COALESCE(jsonb_agg(run_id ORDER BY run_id),'[]'),
      'alertRunIds',COALESCE(jsonb_agg(run_id ORDER BY run_id) FILTER(WHERE has_alert),'[]'),
      'categories',jsonb_build_object('LINK',count(*) FILTER(WHERE link_alert),'DOM',count(*) FILTER(WHERE dom_alert),
        'A11Y',count(*) FILTER(WHERE a11y_alert),'VISUAL',count(*) FILTER(WHERE visual_alert))) AS value
    FROM current_runs
  ), journey_rates AS (
    SELECT journey_id, count(*) AS sample_count, count(*) FILTER (WHERE is_pass) AS passed,
      count(*) FILTER (WHERE quality='WARN') AS warnings,
      CASE WHEN bool_and(is_pass) THEN 100
        ELSE least(99.99,round(100.0 * count(*) FILTER (WHERE is_pass) / count(*),2)) END AS pass_rate
      ,jsonb_agg(DISTINCT run_id) AS latest_run_ids
    FROM current_samples GROUP BY journey_id
  ), recent AS (
    SELECT run_id AS id, journey_name AS "journeyName", environment_name AS "environmentName",
      trigger_type AS trigger, run_status AS status, pull_request_number AS "pullRequestNumber",
      CASE WHEN run_status IN ('FAILED','TIMED_OUT') THEN 'BLOCK'
        WHEN run_status<>'PASSED' THEN 'UNKNOWN'
        WHEN bool_or(quality='BLOCK') THEN 'BLOCK' WHEN bool_or(quality='WARN') THEN 'WARN'
        WHEN bool_and(quality='PASS') THEN 'PASS' ELSE 'UNKNOWN' END AS quality,
      array_agg(DISTINCT browser ORDER BY browser) AS browsers,
      array_agg(DISTINCT runner_arch ORDER BY runner_arch) AS "runnerArchitectures",
      array_agg(id) AS variant_ids,
      count(*) AS "variantCount",round(avg(duration_ms)) AS "durationMs",run_duration_ms AS "elapsedMs",created_at AS "createdAt"
    FROM current_samples WHERE ($8::uuid IS NULL OR jsonb_exists(policies,($8::uuid)::text))
    GROUP BY run_id,journey_name,environment_name,trigger_type,pull_request_number,run_status,created_at,run_duration_ms
    ORDER BY created_at DESC,run_id DESC LIMIT 12
  )
  SELECT jsonb_build_object('sampleCount',s.sample_count,'passed',s.passed,'passRate',s.pass_rate,
      'avgDurationMs',s.avg_duration,'durationSampleCount',s.duration_count,'categories',s.categories,
      'runCount',(SELECT count(DISTINCT run_id) FROM samples),'variantCount',(SELECT count(*) FROM samples),
      'journeyCount',(SELECT count(DISTINCT journey_id) FROM samples),'siteCount',(SELECT count(*) FROM site_matrix),
      'alertCount',s.alerts,'runsLast24h',(
        SELECT jsonb_object_agg(trigger,c.total) FROM unnest(ARRAY['MANUAL','SCHEDULE','API','CI']) trigger
        CROSS JOIN LATERAL (SELECT count(DISTINCT run_id) AS total FROM matching_samples
          WHERE trigger_type=trigger AND created_at >= $2::timestamptz - interval '24 hours') c
      ),'statusCounts',(
        SELECT jsonb_object_agg(state,c.total) FROM unnest(ARRAY['PENDING','QUEUED','RUNNING','PASSED','FAILED','TIMED_OUT','CANCELLED']) state
        CROSS JOIN LATERAL (SELECT count(*) AS total FROM samples WHERE status=state) c
      )) AS summary,
    (SELECT value FROM current_health) AS "currentHealth",
    COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.name,m.id) FROM site_matrix m),'[]') AS sites,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id',j.id,'name',j.name,'persona',j.persona,
        'stepCount',COALESCE(jsonb_array_length(v.compiled_plan->'steps'),0),'passRate',jr.pass_rate,
        'sampleCount',COALESCE(jr.sample_count,0),'passed',COALESCE(jr.passed,0),'warningCount',COALESCE(jr.warnings,0),
        'latestRunIds',COALESCE(jr.latest_run_ids,'[]')) ORDER BY j.slug)
      FROM journeys j LEFT JOIN journey_versions v ON v.id=j.current_version_id
      LEFT JOIN journey_rates jr ON jr.journey_id=j.id WHERE $9::boolean AND j.enabled),'[]') AS journeys,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('at',t.at,'sampleCount',t.sample_count,'passed',t.passed,
      'passRate',t.pass_rate,'avgDurationMs',t.avg_duration,'durationSampleCount',t.duration_count,'categories',t.categories)
      ORDER BY t.at) FROM trend t),'[]') AS trend,
    COALESCE((SELECT jsonb_agg((to_jsonb(r)-'variant_ids') || to_jsonb(n) ORDER BY r."createdAt" DESC,r.id DESC)
      FROM recent r CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE executed AND NOT has_alert) AS "passedSteps",
          count(*) FILTER (WHERE executed AND has_alert) AS "warningSteps",count(*) AS "totalSteps"
        FROM (SELECT bool_and(step.status='PASSED') AS executed, bool_or(review.has_alert) AS has_alert
          FROM step_runs step JOIN step_review_quality review ON review.step_run_id=step.id AND review.variant_id=step.variant_id
          WHERE step.variant_id=ANY(r.variant_ids) GROUP BY step.step_key) node
      ) n),'[]') AS "recentRuns"
  FROM summary s
`;

async function readDashboard(db: Database, filters: DashboardFilter, mayReadCatalog: boolean): Promise<Dashboard> {
  try {
    const result = await one<Omit<Dashboard, 'filters'>>(db, dashboardSql, [
      filters.from, filters.to, filters.timeZone, filters.environmentId, filters.runnerArch, filters.q, filters.granularity,
      filters.recentSiteId, mayReadCatalog,
    ]);
    return { filters, ...result };
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === '22023') {
      throw new HttpError(422, 'DASHBOARD_TIME_ZONE_INVALID', '数据库无法识别所选时区');
    }
    throw error;
  }
}

export function registerDashboardRoutes(app: FastifyInstance, options: CatalogOptions) {
  const { database, localAuth, appOrigin } = options;
  const auth = new LocalAuth(database, localAuth, appOrigin);
  const querySchema = { tags: ['Dashboard'], querystring: filterQuery, response: { 200: resource } };
  app.get<{ Querystring: Static<typeof filterQuery> }>(API_V1_PREFIX + '/dashboard', { schema: querySchema }, async (request, reply) => {
    const actor = await auth.require(request, 'run:read');
    reply.header('Cache-Control', 'private, no-store');
    return { data: await readDashboard(database, normalize(request.query), actor.permissions.includes('catalog:read')) };
  });
  for (const section of ['summary', 'sites', 'trend'] as const) {
    app.get<{ Querystring: Static<typeof filterQuery> }>(API_V1_PREFIX + '/dashboard/' + section,
      { schema: querySchema }, async (request, reply) => {
        await auth.require(request, 'run:read');
        reply.header('Cache-Control', 'private, no-store');
        return { data: (await readDashboard(database, normalize(request.query), false))[section] };
      });
  }
  app.get<{ Querystring: Static<typeof weeklyQuery> }>(API_V1_PREFIX + '/reports/quality',
    { schema: { tags: ['Dashboard'], querystring: weeklyQuery } }, async (request, reply) => {
      const actor = await auth.require(request, 'run:read');
      const snapshot = await readDashboard(database, normalize(request.query), actor.permissions.includes('catalog:read'));
      return reply.header('Cache-Control', 'private, no-store')
        .header('Content-Disposition', 'attachment; filename="openkylin-quality.json"')
        .type('application/json; charset=utf-8')
        .send({ ...snapshot, exportedAt: new Date().toISOString() });
    });
  app.get(API_V1_PREFIX + '/runners', { schema: { tags: ['Dashboard'], response: { 200: resource } } }, async (request, reply) => {
    await auth.require(request, 'run:read');
    reply.header('Cache-Control', 'private, no-store');
    const { rows } = await database.query<DashboardRunner>(String.raw`
      SELECT a.arch,COALESCE(w.browsers,'{}') AS browsers,COALESCE(w.worker_count,0)>0 AS online,
        COALESCE(w.worker_count,0) AS "workerCount",COALESCE(w.capacity,0) AS capacity,
        (SELECT count(*)::int FROM run_variants WHERE runner_arch=a.arch AND status='RUNNING') AS active,
        w.heartbeat_at AS "lastHeartbeatAt"
      FROM unnest($1::text[]) WITH ORDINALITY a(arch,position)
      LEFT JOIN LATERAL (
        SELECT count(DISTINCT r.id)::int AS worker_count, count(b.browser)::int AS capacity,
          array_agg(DISTINCT b.browser ORDER BY b.browser) AS browsers,
          max(r.expires_at)-interval '15 seconds' AS heartbeat_at
        FROM runner_capabilities r CROSS JOIN LATERAL unnest(r.browsers) b(browser)
        WHERE r.arch=a.arch AND r.expires_at>now()
      ) w ON true ORDER BY a.position
    `, [runnerArchitectures]);
    return { data: rows };
  });
}
