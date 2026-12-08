import { readFile } from 'node:fs/promises';
import { publicCommunityEnvironment, publicCommunitySites, readFixtureOrigins } from '@openkylin/contracts';
import type { DslDocument } from '@openkylin/contracts';
import { createEnvironment, createSite, readEnvironment, readSite, updateEnvironment, updateSite } from './catalog/assets.js';
import { localIssuer } from './catalog/auth.js';
import type { Database } from './catalog/database.js';
import { HttpError } from './catalog/database.js';
import { createJourney, publishVersion, readJourney, updateJourney } from './journeys/store.js';

type CommunityProfile = {
  fixturePaths: Record<string, string[]>;
  journeys: { id: string; version: string; document: DslDocument }[];
};

async function seedAdministrator(db: Database) {
  const { rows: [actor] } = await db.query<{ id: string; displayName: string }>(`
    SELECT users.id,users.display_name AS "displayName" FROM users JOIN user_roles ON user_roles.user_id=users.id
    JOIN role_permissions ON role_permissions.role_id=user_roles.role_id
    WHERE users.issuer=$1 AND users.subject='admin' AND users.enabled
      AND role_permissions.permission IN ('journey:publish','site:write','environment:write')
    GROUP BY users.id HAVING count(DISTINCT role_permissions.permission)=3
  `, [localIssuer]);
  if (!actor) throw new HttpError(403, 'SEED_ADMIN_REQUIRED', '载入社区样例需要已启用的开发管理员和发布、站点及环境权限');
  return actor;
}

async function publishCommunityJourneys(db: Database, profile: Pick<CommunityProfile, 'journeys'>,
  actor: Awaited<ReturnType<typeof seedAdministrator>>, environmentId: string, origins: readonly string[], note: string) {
  for (const { id, version, document } of profile.journeys) {
    const { id: journeySlug, name, persona } = document.meta;
    const { rows: [existing] } = await db.query<{ id: string; deletedAt: string | null }>('SELECT id,deleted_at AS "deletedAt" FROM journeys WHERE slug=$1', [journeySlug]);
    if (existing?.deletedAt) continue;
    let journey = existing ? await readJourney(db, existing.id, true) : await createJourney(db, { slug: journeySlug, name, persona });
    if ((await db.query('SELECT id FROM journey_versions WHERE journey_id=$1 AND version=$2', [journey.id, version])).rowCount) continue;
    if (journey.name !== name || journey.persona !== persona) journey = await updateJourney(db, { ...journey, name, persona });
    await publishVersion(db, journey, actor, {
      source: JSON.stringify(document, null, 2), format: 'json', version, schemaVersion: '1.0.0',
      validationEnvironmentId: environmentId, notes: id + ' ' + note,
    }, origins);
  }
}

export async function seedCommunityJourneys(db: Database) {
  const origins = readFixtureOrigins(process.env);
  const actor = await seedAdministrator(db);
  const profile: CommunityProfile = JSON.parse(await readFile(
    new URL('../../../fixtures/community-journeys.json', import.meta.url), 'utf8',
  ));
  const siteOrigins: Record<string, string> = {};
  for (const [index, slug] of ['fixture-home', 'fixture-docs'].entries()) {
    const { rows: [entry] } = await db.query<{ id: string }>('SELECT id FROM sites WHERE slug=$1', [slug]);
    if (!entry) throw new HttpError(422, 'FIXTURE_SITE_MISSING', '请先初始化受控站点');
    const site = await readSite(db, entry.id, true);
    const origin = origins[index];
    if (!site.enabled || site.origin !== origin) {
      throw new HttpError(422, 'FIXTURE_SITE_CHANGED', '受控站点已停用或来源已修改，无法追加社区演练路径');
    }
    const missingPaths = profile.fixturePaths[slug].filter((path) => !site.allowedReadPaths.includes(path));
    if (missingPaths.length) {
      const allowedReadPaths = [...site.allowedReadPaths, ...missingPaths];
      if (allowedReadPaths.length > 50) throw new HttpError(422, 'FIXTURE_PATH_LIMIT', '受控站点的只读路径超出上限');
      await updateSite(db, { ...site, allowedReadPaths });
    }
    siteOrigins[site.id] = origin;
  }

  const slug = 'community-fixtures';
  const { rows: [previous] } = await db.query<{ id: string }>('SELECT id FROM environments WHERE slug=$1', [slug]);
  const env = previous ? await readEnvironment(db, previous.id, true) : await createEnvironment(db, {
    slug, name: '社区旅程（受控预发）', kind: 'STAGING', enabled: true,
    siteOrigins, defaults: {}, variables: {}, credentialRefs: {}, domainTemplate: null, timeZone: 'Asia/Shanghai',
  });
  if (env.kind !== 'STAGING' || !env.enabled || Object.entries(siteOrigins).some(([id, origin]) => env.siteOrigins[id] !== origin)) {
    throw new HttpError(422, 'FIXTURE_ENVIRONMENT_CHANGED', '社区样例环境配置已修改，无法发布样例旅程');
  }
  await publishCommunityJourneys(db, profile, actor, env.id, origins, '社区只读旅程，仅使用本地受控页面');
}

export async function seedPublicCommunityJourneys(db: Database) {
  if (process.env.COMMUNITY_PUBLIC_ENABLED !== '1') {
    throw new HttpError(422, 'COMMUNITY_PUBLIC_DISABLED', '公开验收需要设置 COMMUNITY_PUBLIC_ENABLED=1');
  }
  const actor = await seedAdministrator(db);
  const profile: Pick<CommunityProfile, 'journeys'> = JSON.parse(await readFile(
    new URL('../../../fixtures/community-public.json', import.meta.url), 'utf8',
  ));
  const siteOrigins: Record<string, string> = {};
  for (const [slug, site] of Object.entries(publicCommunitySites)) {
    const { rows: [existing] } = await db.query<{ id: string }>('SELECT id FROM sites WHERE slug=$1', [slug]);
    let saved = existing ? await readSite(db, existing.id, true) : await createSite(db, {
      slug, name: site.name, facilityKind: site.facility, origin: site.origin, owner: 'openKylin 社区', enabled: true,
      healthPath: site.paths[0], allowedReadPaths: [...site.paths], slaMs: 5000, rateLimitPerSec: 1, maxConcurrent: 1,
    });
    if (!saved.enabled || saved.origin !== site.origin) {
      throw new HttpError(422, 'COMMUNITY_PUBLIC_SITE_CHANGED', '请核对已登记的公开站点来源和路径');
    }
    if (site.paths.some((path) => !saved.allowedReadPaths.includes(path))) {
      saved = await updateSite(db, { ...saved, allowedReadPaths: [...new Set([...saved.allowedReadPaths, ...site.paths])] });
    }
    siteOrigins[saved.id] = site.origin;
  }
  const slug = publicCommunityEnvironment;
  const { rows: [previous] } = await db.query<{ id: string }>('SELECT id FROM environments WHERE slug=$1', [slug]);
  let env = previous ? await readEnvironment(db, previous.id, true) : await createEnvironment(db, {
    slug, name: 'openKylin 公开只读验收', kind: 'STAGING', enabled: true,
    siteOrigins, defaults: {}, variables: {}, credentialRefs: {}, domainTemplate: null, timeZone: 'Asia/Shanghai',
  });
  if (env.kind !== 'STAGING' || !env.enabled || Object.entries(siteOrigins).some(([id, origin]) => env.siteOrigins[id] && env.siteOrigins[id] !== origin)
      || Object.keys(env.variables).length || Object.keys(env.credentialRefs).length) {
    throw new HttpError(422, 'COMMUNITY_PUBLIC_ENV_CHANGED', '请核对公开只读验收环境配置');
  }
  if (Object.keys(siteOrigins).some((id) => !Object.hasOwn(env.siteOrigins, id))) {
    env = await updateEnvironment(db, { ...env, siteOrigins: { ...env.siteOrigins, ...siteOrigins } });
  }
  if (!(await db.query("SELECT id FROM environments WHERE slug='community-ci'")).rowCount) {
    await createEnvironment(db, {
      slug: 'community-ci', name: 'CI 回归验收', kind: 'STAGING', enabled: true,
      siteOrigins, defaults: env.defaults, variables: {}, credentialRefs: {}, domainTemplate: null, timeZone: env.timeZone,
    });
  }
  await publishCommunityJourneys(db, profile, actor, env.id, readFixtureOrigins(process.env), '公开社区页面只读验收');
}
