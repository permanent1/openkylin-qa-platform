import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

const origin = new URL(process.env.W34_TEST_API_URL ?? 'http://127.0.0.1:4300');
if (!['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)) throw new Error('Run on an isolated loopback API.');
const base = origin.origin + '/api/v1';
const suffix = randomUUID().slice(0, 8);
const appPassword = process.env.DEV_ADMIN_PASSWORD ?? '123456';
const visitorPassword = process.env.DEV_VIEWER_PASSWORD ?? 'viewer-preview';

async function call(path, { session, body, method = 'GET', match, csrf = true, headers = {} } = {}) {
  const requestHeaders = new Headers(headers);
  if (body) requestHeaders.set('Content-Type', 'application/json');
  if (session) requestHeaders.set('Cookie', session.cookie);
  if (session?.csrf && csrf) requestHeaders.set('X-CSRF-Token', session.csrf);
  if (match) requestHeaders.set('If-Match', match);
  const response = await fetch(base + path, {
    method, headers: requestHeaders, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000),
  });
  const payload = response.status === 204 ? null : await response.json();
  return { status: response.status, headers: response.headers, payload, data: payload?.data, etag: response.headers.get('etag') };
}

async function login(username, password) {
  const result = await call('/auth/login', { method: 'POST', body: { username, password } });
  assert.equal(result.status, 204);
  const header = result.headers.get('set-cookie');
  assert.match(header, /HttpOnly.*SameSite=Strict/);
  const cookie = header.split(';')[0];
  const profile = await call('/me', { session: { cookie } });
  assert.equal(profile.status, 200);
  return { cookie, csrf: profile.data.csrfToken, id: profile.data.id };
}

const siteInput = {
  slug: 'api-stage-' + suffix, name: '阶段 API 测试站点', facilityKind: '文档', owner: '质量平台',
  origin: `https://catalog-${suffix}.example.test`, enabled: true, healthPath: '/healthz', allowedReadPaths: ['/', '/guide'],
  slaMs: 1000, rateLimitPerSec: 4, maxConcurrent: 2,
};

test('catalog administration persists revisions, enforces RBAC and records audit summaries', { timeout: 45000 }, async () => {
  assert.equal((await call('/sites')).status, 401);
  assert.equal((await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'wrong' } })).status, 401);
  assert.equal((await call('/auth/login', {
    method: 'POST', body: { username: 'admin', password: appPassword }, headers: { Origin: 'https://another.example.test' },
  })).status, 403);
  const admin = await login('admin', appPassword);
  const viewer = await login('viewer', visitorPassword);
  assert.equal((await call('/sites', { session: viewer })).status, 200);
  assert.equal((await call('/sites', { session: viewer, method: 'POST', body: siteInput })).status, 403);
  assert.equal((await call('/sites', { session: admin, method: 'POST', body: siteInput, csrf: false })).payload.error.code, 'CSRF_INVALID');
  const created = await call('/sites', { session: admin, method: 'POST', body: siteInput });
  assert.equal(created.status, 201);
  assert.equal(created.etag, '"r1"');
  assert.ok(Number.isFinite(Date.parse(created.data.createdAt)));
  const sitePath = '/sites/' + created.data.id;
  assert.equal((await call(sitePath, { session: admin, method: 'PATCH', body: { owner: '新团队' } })).status, 428);
  assert.equal((await call('/sites', { session: admin, method: 'POST', body: siteInput })).status, 409);
  const competing = await Promise.all(['版本 A', '版本 B'].map((name) => call(sitePath, {
    session: admin, method: 'PATCH', match: created.etag, body: { name },
  })));
  assert.deepEqual(competing.map((entry) => entry.status).sort(), [200, 412]);
  const site = await call(sitePath, { session: admin });
  assert.equal(site.etag, '"r2"');
  assert.equal((await call(sitePath, { session: viewer, method: 'PATCH', match: site.etag, body: { enabled: false } })).status, 403);
  const inactive = await call(sitePath, { session: admin, method: 'PATCH', match: site.etag, body: { enabled: false } });
  assert.equal(inactive.data.enabled, false);
  const firstPage = await call('/sites?limit=1', { session: admin });
  assert.ok(firstPage.payload.page.nextCursor);
  const secondPage = await call('/sites?limit=1&cursor=' + firstPage.payload.page.nextCursor, { session: admin });
  assert.notEqual(firstPage.data[0].id, secondPage.data[0].id);

  const environmentInput = {
    slug: 'stage-' + suffix, name: '阶段测试环境', kind: 'TEST', enabled: true,
    domainTemplate: 'https://pr-{id}.example.test', variables: { REGION: 'qa' }, credentialRefs: { SESSION_REF: 'env://QA_SESSION' },
    siteOrigins: { [created.data.id]: 'https://stage.example.test' }, defaults: { maxRetries: 1 }, timeZone: 'Asia/Shanghai',
  };
  const environment = await call('/environments', { session: admin, method: 'POST', body: environmentInput });
  assert.equal(environment.status, 201, JSON.stringify(environment.payload));
  const envPath = '/environments/' + environment.data.id;
  const change = await call(envPath, { session: admin, method: 'PATCH', match: environment.etag, body: { variables: { REGION: 'staging' } } });
  assert.equal(change.status, 200, JSON.stringify(change.payload));
  assert.notEqual(change.data.revisionId, environment.data.revisionId);
  const fetched = await call(envPath, { session: viewer });
  assert.deepEqual(fetched.data.variables, { REGION: 'staging' });
  assert.deepEqual(fetched.data.credentialRefs, environmentInput.credentialRefs);
  assert.deepEqual(fetched.data.siteOrigins, environmentInput.siteOrigins);
  assert.equal((await call(envPath, {
    session: admin, method: 'PATCH', match: change.etag, body: { variables: { PASSWORD: 'example-value' } },
  })).payload.error.code, 'SECRET_VARIABLE');
  assert.equal((await call(envPath, {
    session: admin, method: 'PATCH', match: change.etag, body: { credentialRefs: { SESSION_REF: 'plain-value' } },
  })).status, 400);
  assert.equal((await call(envPath, { session: viewer, method: 'PATCH', match: change.etag, body: { enabled: false } })).status, 403);

  const defaultsPath = '/settings/execution-defaults';
  const defaults = await call(defaultsPath, { session: admin });
  const savedDefaults = await call(defaultsPath, { session: admin, method: 'PATCH', match: defaults.etag, body: { maxRetries: 3 } });
  assert.equal(savedDefaults.status, 200);
  assert.equal((await call(defaultsPath, { session: viewer })).data.maxRetries, 3);
  assert.equal((await call(defaultsPath, { session: viewer, method: 'PATCH', match: savedDefaults.etag, body: { maxRetries: 1 } })).status, 403);
  assert.equal((await call(defaultsPath, { session: admin, method: 'PATCH', match: savedDefaults.etag, body: { runTimeoutMs: 1000 } })).status, 422);
  assert.equal((await call(defaultsPath, { session: admin, method: 'PATCH', match: savedDefaults.etag, body: { maxRetries: defaults.data.maxRetries } })).status, 200);

  const roles = (await call('/roles', { session: admin })).data;
  const viewerRole = roles.find((role) => role.slug === 'viewer');
  const qaRole = roles.find((role) => role.slug === 'qa');
  const adminRole = roles.find((role) => role.slug === 'administrator');
  assert.equal((await call('/members', { session: viewer })).status, 403);
  assert.equal((await call('/roles', { session: viewer })).status, 403);
  assert.equal((await call('/audit-events', { session: viewer })).status, 403);
  const addedMember = await call('/members', { session: admin, method: 'POST', body: {
    subject: 'qa-' + suffix, displayName: '测试成员', roleIds: [qaRole.id, viewerRole.id],
  } });
  assert.equal(addedMember.status, 201);
  assert.equal(addedMember.data.canSignIn, false);
  assert.equal(addedMember.data.roleIds.length, 2);
  const memberChange = await call('/members/' + addedMember.data.id, { session: admin, method: 'PATCH', match: addedMember.etag, body: { roleIds: [viewerRole.id] } });
  assert.deepEqual(memberChange.data.roleIds, [viewerRole.id]);
  const memberPath = '/members/' + addedMember.data.id;
  const setMember = (match, body) => call(memberPath, { session: admin, method: 'PATCH', match, body });
  const memberLogin = (username, password) => call('/auth/login', { method: 'POST', body: { username, password } });
  const username = 'member-' + suffix;
  const firstPassword = randomUUID();
  const newPassword = randomUUID();
  assert.equal((await setMember(memberChange.etag, { subject: 'ADMIN' })).status, 409);
  const profile = await setMember(memberChange.etag, { subject: username.toUpperCase(), password: firstPassword, displayName: '已开通登录' });
  assert.equal(profile.status, 200);
  assert.equal(profile.data.localLogin, true);
  assert.equal(profile.data.subject, username);
  assert.equal(profile.data.canSignIn, true);
  assert.equal(Object.hasOwn(profile.data, 'password'), false);
  const memberSession = await login(username, firstPassword);
  const renamed = await setMember(profile.etag, { subject: username + '-new' });
  assert.equal(renamed.status, 200);
  assert.equal((await call('/me', { session: memberSession })).status, 401);
  assert.equal((await memberLogin(username, firstPassword)).status, 401);
  const renamedSession = await login(renamed.data.subject, firstPassword);
  const reset = await setMember(renamed.etag, { password: newPassword });
  assert.equal(reset.status, 200);
  assert.equal((await call('/me', { session: renamedSession })).status, 401);
  assert.equal((await memberLogin(renamed.data.subject, firstPassword)).status, 401);
  const resetSession = await login(renamed.data.subject, newPassword);
  const disabled = await setMember(reset.etag, { enabled: false });
  assert.equal(disabled.data.enabled, false);
  assert.equal((await call('/me', { session: resetSession })).status, 401);
  assert.equal((await memberLogin(renamed.data.subject, newPassword)).status, 401);
  const reenabled = await setMember(disabled.etag, { enabled: true });
  assert.equal(reenabled.data.enabled, true);
  assert.equal((await call('/me', { session: resetSession })).status, 401);
  await login(renamed.data.subject, newPassword);
  const currentAdmin = await call('/members/' + admin.id, { session: admin });
  assert.equal((await call('/members/' + admin.id, { session: admin, method: 'PATCH', match: currentAdmin.etag, body: { enabled: false } })).payload.error.code, 'LAST_ADMIN');
  assert.equal((await call('/roles/' + adminRole.id, {
    session: admin, method: 'PATCH', match: '"r' + adminRole.revision + '"',
    body: { permissions: adminRole.permissions.filter((permission) => permission !== 'rbac:write') },
  })).payload.error.code, 'LAST_ADMIN');
  const viewerPath = '/roles/' + viewerRole.id;
  const granted = await call(viewerPath, {
    session: admin, method: 'PATCH', match: '"r' + viewerRole.revision + '"',
    body: { permissions: [...viewerRole.permissions, 'site:write'] },
  });
  assert.equal(granted.status, 200);
  try {
    assert.ok((await call('/me', { session: viewer })).data.permissions.includes('site:write'));
    assert.equal((await call(sitePath, { session: viewer, method: 'PATCH', match: inactive.etag, body: { enabled: true } })).status, 200);
  } finally {
    assert.equal((await call(viewerPath, { session: admin, method: 'PATCH', match: granted.etag, body: { permissions: viewerRole.permissions } })).status, 200);
  }
  assert.ok(!(await call('/me', { session: viewer })).data.permissions.includes('site:write'));
  const audit = await call('/audit-events?limit=100', { session: admin });
  assert.ok(audit.data.some((event) => event.actorId === admin.id && event.resourceId === environment.data.id
    && event.beforeRevision === 1 && event.afterRevision === 2 && event.changedFields.includes('variables')));
  assert.ok(!JSON.stringify(audit.data).includes('env://QA_SESSION'));
  assert.ok(!JSON.stringify(audit.data).includes('password_hash'));
  assert.ok(!JSON.stringify(audit.data).includes(firstPassword));
  assert.ok(!JSON.stringify(audit.data).includes(newPassword));
  assert.equal((await call('/auth/logout', { session: viewer, method: 'POST' })).status, 204);
  assert.equal((await call('/me', { session: viewer })).status, 401);
});
