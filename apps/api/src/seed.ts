import { Pool } from 'pg';
import { readDatabaseUrl } from './config.js';
import { hashPassword, localIssuer } from './catalog/auth.js';
import { createEnvironment, createSite } from './catalog/assets.js';
import { HttpError, transaction } from './catalog/database.js';
import { lockRbac } from './catalog/rbac.js';
import { seedCommunityJourneys, seedPublicCommunityJourneys } from './seed-community.js';

function readPassword(variable: string) {
  const password = process.env[variable];
  if (!password || password.length < 6 || password.length > 128) throw new Error(`请设置 ${variable}（6–128 个字符）`);
  return password;
}

async function seed() {
  if (process.env.AUTH_MODE !== 'development' || process.env.NODE_ENV === 'production') throw new Error('仅开发模式可初始化本地账号');
  const databaseUrl = readDatabaseUrl();
  if (!['127.0.0.1', '[::1]', 'localhost'].includes(new URL(databaseUrl).hostname)) throw new Error('开发数据只能初始化到本机数据库');
  const accounts = [
    { subject: 'admin', name: '开发管理员', role: 'administrator', hash: await hashPassword(readPassword('DEV_ADMIN_PASSWORD')) },
    { subject: 'viewer', name: '开发访客', role: 'viewer', hash: await hashPassword(readPassword('DEV_VIEWER_PASSWORD')) },
  ];
  const db = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });
  try {
    await transaction(db, async (client) => {
      await lockRbac(client);
      for (const account of accounts) {
        const { rows: [user] } = await client.query<{ id: string }>(`
          INSERT INTO users (issuer,subject,display_name,password_hash) VALUES ($1,$2,$3,$4)
          ON CONFLICT (issuer,subject) DO NOTHING RETURNING id
        `, [localIssuer, account.subject, account.name, account.hash]);
        if (user) await client.query('INSERT INTO user_roles (user_id,role_id) SELECT $1,id FROM roles WHERE slug=$2', [user.id, account.role]);
      }
      if (process.argv.includes('--community-public-only')) {
        await seedPublicCommunityJourneys(client);
        return;
      }
      const fixtureSites = [
        { slug: 'fixture-home', name: '受控官网', facilityKind: '官网', origin: process.env.FIXTURE_HOME_ORIGIN || 'http://127.0.0.1:4175' },
        { slug: 'fixture-docs', name: '受控文档', facilityKind: '文档', origin: process.env.FIXTURE_DOCS_ORIGIN || 'http://127.0.0.1:4176' },
      ];
      const origins: Record<string, string> = {};
      for (const site of fixtureSites) {
        const { rows: [existing] } = await client.query<{ id: string; origin: string | null }>('SELECT id,origin FROM sites WHERE slug=$1', [site.slug]);
        const saved = existing ?? await createSite(client, { ...site, owner: '质量平台', enabled: true,
          healthPath: '/healthz', allowedReadPaths: site.slug === 'fixture-docs' ? ['/', '/guide', '/missing'] : ['/', '/guide'],
          slaMs: 1000, rateLimitPerSec: 5, maxConcurrent: 2 });
        if (saved.origin) origins[saved.id] = saved.origin;
      }
      for (const entry of [
        { slug: 'prod', name: '生产环境（只读）', kind: 'PRODUCTION' },
        { slug: 'staging', name: '预发环境', kind: 'STAGING' },
        { slug: 'ci-preview', name: 'CI 预览环境', kind: 'CI_PREVIEW' },
      ] as const) {
        if ((await client.query('SELECT id FROM environments WHERE slug=$1', [entry.slug])).rowCount) continue;
        await createEnvironment(client, {
          ...entry, enabled: entry.kind !== 'PRODUCTION', domainTemplate: null, variables: {},
          credentialRefs: {}, defaults: {}, timeZone: 'Asia/Shanghai',
          siteOrigins: entry.kind === 'PRODUCTION' ? {} : origins,
        });
      }
      if (process.argv.includes('--community-journeys')) await seedCommunityJourneys(client);
      if (process.argv.includes('--community-public')) await seedPublicCommunityJourneys(client);
    });
    console.log(process.argv.includes('--community-public-only') ? '开发账号、社区平台与公开旅程已初始化。' : '开发账号与受控站点已初始化。');
  } finally {
    await db.end();
  }
}

seed().catch((error: unknown) => {
  console.error(error instanceof HttpError || (error instanceof Error && error.message.startsWith('请设置'))
    ? error.message : '开发数据初始化失败，请检查开发模式、数据库连接和迁移。');
  process.exitCode = 1;
});
