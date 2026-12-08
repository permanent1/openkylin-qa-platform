# API 契约 v1

相关章节：[API／CI 使用指南](#api-ci-guide) · [PR 与发布示例](#ci-examples)


2026-12-05 令牌管理补充：`GET /tokens/{id}` 读取授权元数据；`DELETE /tokens/{id}` 需 `token:manage`、`rbac:write` 与 CSRF，立即撤销并软删除。列表、详情、撤销和 Bearer 校验均排除已删除令牌，历史批次引用保留。元数据新增 `actorId, createdAt`。完整密钥只随创建响应返回，后续查询不能恢复。迁移：`019_execution_token_deletion.sql`。

任务列表「待处理告警」复用 `GET /dashboard` 的 `currentHealth.alertRunIds`，取每旅程／环境最新终态，排除已被新通过运行取代的旧告警。重跑入口调用既有 `POST /runs/{id}/rerun`，沿用原记录的已发布版本、环境和执行矩阵。

2026-12-05：管理端补齐 API／CI 触发与执行令牌入口，接入方法见 [触发指南](API.md#api-ci-guide)。旅程 `latestRun` 增加 `id` 供状态跳转；运行组合增加 `queueRetryCount, queueDeadlineAt`，排队首次到期补投一次，再次到期为 `QUEUE_TIMEOUT`。视觉 MATCH 的截图不能创建新基线候选，返回 `409 BASELINE_UNCHANGED`。审计页面按 `limit=10,cursor` 读取并支持全部记录 CSV 下载。

2026-12-04 管理接口补充：

| 接口 | 约束 |
| --- | --- |
| DELETE `/journeys/{id}` | 管理员及旅程管理／目录读取权限、CSRF、`If-Match`；关联进行中的运行、启用调度或门禁时返回 409；软删除保留发布版本与证据 |
| DELETE `/monitor-incidents/{id}` | 管理员及巡检管理／运行读取权限、CSRF；软删除事件，保留观测，不修改恢复结论；再次删除返回 404 |

`VisualResult.ignoredRegions` 是可选的 `{x,y,width,height}[]`，记录论坛动态帖子区域，原始截图保留。修改已排除页面的元数据不重新纳管该页面；审批仍校验站点、环境和只读路径。见动态内容与资产初审（本地归档：`logs/DYNAMIC_VISUAL_AND_INVENTORY_2026-12-04.md`）。

A3贡献仓库、台账、核验及导出接口见 [贡献台账](OPERATIONS.md#contributions-rest-api)。

A2 页面清单、审批、发现、探测和覆盖统计接口见 [全局页面巡检](EXECUTION.md#page-inspection)。

A1 已增加持续巡检配置、观测与故障事件接口，字段、鉴权、错误码和幂等约定见 [A1 巡检文档](EXECUTION.md#continuous-monitoring-数据与接口)。原运行、证据与 CI 接口保持兼容。

`DELETE /monitor-policies/:id` 删除已暂停且执行／归档完成的策略，需要管理员 `rbac:write`、`schedule:write`、`run:read`、CSRF 和 `If-Match: "rN"`。软删除保留观测与事件，列表不再显示，旧配置不可编辑或执行；历史观测与事件仍可授权读取。

本文定义 REST 接口。已实现健康检查、开发登录、资产、环境、执行默认值、成员、角色、审计、旅程版本以及受控手动执行和节点查询。可从 `/api/v1/openapi.json` 获取当前实现的路由。工作区以 `packages/contracts` 中的共享 Schema 为单一来源。Fastify 注册由仓库维护的路由 Schema，Web 客户端引用同一契约的类型。DSL 校验只接受数据和已注册动作。参考 [Fastify 校验与序列化](https://fastify.dev/docs/latest/Reference/Validation-and-Serialization/)。

## 通用约定

- 业务前缀为 `/api/v1`，以下表格省略前缀。生产 Web 和 API 同源。JSON 使用 UTF-8、字段用 camelCase，时间用 RFC 3339 UTC，时长用毫秒，界面按环境或用户时区显示。
- 单资源返回 `{data: …}`。列表返回 `{data: […], page: {nextCursor: string | null}}`，默认 `limit=25`、最大 100。运行按 `createdAt,id` 倒序，其他资源采用稳定排序，客户端改变筛选时丢弃游标。
- 可变资源 GET 返回 `ETag: "r3"`。PATCH、覆盖已有草稿的 PUT，以及发布和启停等涉及可变资源的操作要求 `If-Match`，缺失返回 428，过期返回 412。Web 遇到冲突重读并提供对比和重试。
- 创建运行返回 `202 Accepted` 和 `Location`。手动／外部 API／CI 请求携带 `Idempotency-Key`。相同主体、路由与请求体重试返回原批次，不同请求体复用同一键返回 409。Cron 以策略 ID 和计划时刻去重。
- 错误返回稳定 `code`、用户可读 `message`、`requestId` 及可选的 `details`。字段或 DSL 诊断放在 `details`，不返回堆栈、目标站点凭据或对象存储路径。

```json
{
  "error": {
    "code": "DSL_INVALID",
    "message": "DSL 校验失败",
    "requestId": "req-56",
    "details": [
      { "path": "/steps/1/locator", "line": 24, "column": 5, "code": "REQUIRED", "message": "缺少定位器" }
    ]
  }
}
```

| HTTP | 场景 | 客户端处理 |
| --- | --- | --- |
| 400 | JSON、参数形状错误 | 展示字段错误 |
| 401 / 403 | 未登录或权限不足 | 登录或提示缺少权限 |
| 404 / 410 | 资源不存在或已过期 | 显示资源不可用，保留运行摘要 |
| 409 / 412 / 428 | 状态冲突、版本冲突、缺少条件头 | 重新读取最新状态或排查幂等键 |
| 422 | DSL、目标环境、矩阵或配置语义错误 | 保留表单并定位诊断 |
| 429 | 触发配额超过上限 | 遵循 `Retry-After` |
| 503 | 依赖不可用，暂不能接受或查询 | 展示请求号及重试提示 |

## 身份与权限

浏览器使用服务端会话 cookie，生产启用 TLS、HttpOnly、SameSite 与 CSRF 检查。平台管理员配置身份提供方，生产绑定经过确认的 OIDC 服务。开发演示身份只允许在隔离开发环境启用。API／CI 使用受限 Bearer token，令牌权限、环境、仓库和到期时间由服务端校验，令牌明文仅创建时返回一次。界面从 `GET /me` 取得有效能力，服务端每次操作仍独立授权。

本地数据模式的 `POST /auth/login` 接受 `{username,password}` 并在成功后返回 204 与 HttpOnly、SameSite=Strict 的会话 cookie。`GET /me` 返回当前角色能力与 CSRF 令牌。授权写入及 `POST /auth/logout` 必须带 `X-CSRF-Token`，浏览器请求还校验 Origin。登录仅在 `AUTH_MODE=development` 且服务绑定回环地址时启用。生产 OIDC 和服务令牌属于后续交付。

| 能力 | 用途 |
| --- | --- |
| `catalog:read`、`run:read` | 查看资产、旅程、看板和可见运行 |
| `site:write`、`environment:write` | 修改资产、环境和默认配置 |
| `rbac:write` | 分配成员和角色，变更权限 |
| `journey:write`、`journey:publish` | 保存草稿、发布版本 |
| `run:trigger`、`run:cancel`、`schedule:write` | 触发、停止运行和管理策略 |
| `evidence:read`、`baseline:write` | 读取受保护证据、审批和替换基线 |
| `gate:write`、`token:manage` | 管理门禁规则与服务令牌 |

默认提供超级管理员、QA、SIG 维护者和只读访客。首版角色按平台分配，外部令牌限制目标环境与仓库。创建、撤销令牌要求 `token:manage`。成员列表、角色配置和审计仅向具备 `rbac:write` 的会话开放，常规会话可通过 `/me` 读取自己的角色。对于越权的非公开证据，统一返回 404，避免枚举对象。

## 资产、环境、成员

| 方法与路径 | 请求或结果 | 写权限 |
| --- | --- | --- |
| GET `/me` | `id, displayName, roleIds, permissions, csrfToken` | — |
| GET / POST `/sites` | 查询或创建 `slug, name, facilityKind, owner, origin, enabled, healthPath, slaMs, allowedReadPaths, rateLimitPerSec, maxConcurrent` | `site:write` |
| GET / PATCH `/sites/{siteId}` | 站点明细，条件更新或停用 | `site:write` |
| GET / POST `/environments` | 查询或创建 `slug, name, kind, domainTemplate, siteOrigins, variables, credentialRefs, defaults, timeZone, enabled` | `environment:write` |
| GET / PATCH `/environments/{environmentId}` | 条件更新发布一个环境修订，响应包括 `revisionId`。变量限非秘密配置，凭据只返回引用 | `environment:write` |
| GET / PATCH `/settings/execution-defaults` | `stepTimeoutMs, runTimeoutMs, maxRetries, maxConcurrent, rateLimitPerSec, visualThresholdBps` 和版本号 | `environment:write` |
| GET / POST `/members` | 查成员或登记身份关联 `subject, displayName, roleIds`。登记成员无本地密码 | `rbac:write` |
| GET / PATCH `/members/{memberId}` | 查询及条件更新 `displayName, roleIds, enabled`。本地成员（`localLogin: true`）还可更新 `subject` 或设置 `password`，禁止停用最后一个可登录管理员或移除其管理权限 | `rbac:write` |
| GET `/roles`、GET / PATCH `/roles/{roleId}` | 角色及权限枚举，修改权限须同时写审计 | `rbac:write` |
| GET / POST `/tokens`、POST `/tokens/{tokenId}/revoke` | 列表仅返回元数据。创建限定 `scopes, environmentIds, repository, expiresAt`。轮换通过新建和撤销完成 | `token:manage` |
| GET `/audit-events` | 按资源、操作者、时间查询审计元数据 | 管理权限 |

`origin` 保存站点的主来源。现场从 W1–W2 升级的存量站点在补录前可返回 `null`。`siteOrigins` 是 `siteId → 具体 origin` 映射，域名模板用于辅助编排。运行目标的解析与最终 allowlist 检查将在 Runner 阶段接入。时区默认 `Asia/Shanghai`。`credentialRefs` 只接收 `env://NAME` 或 `vault://path` 形式的引用，审计保存字段名与修订号。PATCH 中的映射对象用提供的完整映射替换该字段。

本地登录用户名统一为小写。密码须包含至少一个非空白字符，长度为 6–128 个字符。密码仅在更新时提交，响应和审计存储均无密码值。停用账号、修改登录用户名或设置密码会撤销该成员的现有会话。重新启用后，成员可使用当前登录信息重新登录。

## DSL 草稿与发布

| 方法与路径 | 请求或结果 |
| --- | --- |
| GET `/dsl/schemas/{schemaVersion}` | 支持的 DSL Schema 和版本 |
| GET / POST `/journeys` | 搜索 `q, persona, siteId, enabled`。列表还返回当前版本号、节点数、站点顺序和版本校验环境。拥有 `run:read` 时附带当前版本最近一次运行状态。创建时填 `slug, name, persona`，可同时提交 `draft: { source, format, environmentId }`。API 校验指定环境下的 DSL 后在同一事务中创建旅程和草稿，并返回 `validation`。校验失败返回 422 和诊断 |
| GET / PATCH `/journeys/{journeyId}` | 查询元数据、已发布版本信息或修改旅程属性 |
| GET / PUT `/journeys/{journeyId}/draft` | 读取或条件保存 `source, format, baseVersionId`。无效草稿仍可保存编辑进度，返回诊断。首次保存可用 `If-None-Match: *` |
| POST `/journeys/{journeyId}/validate` | `source, format, environmentId`。返回 `valid, diagnostics, compiledSummary`。合法的校验请求即使内容无效也返回 200 |
| GET `/journeys/{journeyId}/versions`、GET `/journeys/{journeyId}/versions/{versionId}` | 版本列表、原文、结构化步骤、摘要、作者 |
| POST `/journeys/{journeyId}/versions` | `source, format, schemaVersion, version, validationEnvironmentId, notes`，附旅程 `If-Match`。服务端按所选环境重新校验，失败 422，成功 201。实际运行时仍复核运行环境 |
| GET `/journeys/{journeyId}/diff?fromVersionId=…&toVersionId=…` | 返回文本对比和步骤级变更。两版本必须属于同一旅程 |

草稿编辑和试运行要求 `journey:write`。发布要求 `journey:publish`。文档中的 DSL 字段定义见 [DSL](DSL.md)。UI 的「保存新版本」调用发布接口，校验失败时仍停留在草稿。

W5–W6 的首次草稿保存必须带 `If-None-Match: *`。`PUT /draft` 可额外传 `environmentId`，返回编辑草稿及面向该环境的诊断。发布和试运行都会在服务端重新校验实际目标。版本差异给出并排源码，以及新增、删除、修改的稳定节点 ID。

## 触发、调度和任务

### POST `/run-batches`

W5–W6 开放 `MANUAL`，每批一条旅程、一个 Chromium 视口、一个 x86_64 实例。允许已发布版本或受控草稿试运行。省略矩阵时优先使用 YAML 中的矩阵，否则使用 1440×900 的桌面视口。此阶段的请求校验拒绝尚未上线的触发方式、矩阵和检测配置。下例包含后续阶段字段。

`trigger` 接受 `MANUAL | API | CI`。服务端根据调用身份校验触发类型，`SCHEDULE` 由调度器内部产生。公开接口用 `mode: STANDARD | TRIAL` 区分运行用途。标准模式必须传已发布的 `journeyVersionId`。试运行限定单条旅程和受控环境，可传已发布版本，或传 `draft: {journeyId, source, format, schemaVersion}`。同一项的两种输入互斥。

```json
{
  "trigger": "MANUAL",
  "mode": "STANDARD",
  "environmentId": "env-staging",
  "journeys": [{ "journeyVersionId": "jv-docs-3" }],
  "matrix": {
    "browsers": ["chromium", "firefox"],
    "viewports": [{ "id": "desktop", "width": 1440, "height": 900 }, { "id": "mobile", "width": 390, "height": 844 }],
    "runnerArch": "x86_64"
  },
  "runtimeOverrides": { "stepTimeoutMs": 15000, "maxRetries": 1 },
  "checks": ["links", "dom", "a11y", "visual"]
}
```

CI 还需 `ci: {repository, commitSha, ref, pullRequestNumber?, gateRuleId?}`。服务端固定有效规则版本。浏览器枚举 `chromium|firefox|webkit`，Runner 架构枚举 `x86_64|arm64|riscv64`，架构描述 Worker 实际运行架构。矩阵以浏览器 × 视口展开，API 验证租约容量上限、Worker 能力及环境许可。若 `checks` 与必需规则或步骤断言冲突，返回 422。

响应 `data: {batchId, status, runIds, statusUrl}`。一个批次内每个旅程一条 `Run`，每个浏览器和视口组合一条 `RunVariant`。运行状态枚举均为 `PENDING | QUEUED | RUNNING | PASSED | FAILED | TIMED_OUT | CANCELLED`。质量结果单独用 `quality: PASS | WARN | BLOCK | UNKNOWN` 表示，分别对应已完成且无异常、存在告警、存在阻断项、尚无足够结果。前端可将已执行成功且有告警的记录显示成「告警」。

```json
{
  "data": {
    "batchId": "batch-001",
    "status": "PENDING",
    "runIds": ["run-001"],
    "statusUrl": "/api/v1/run-batches/batch-001"
  }
}
```

| 方法与路径 | 请求或结果 |
| --- | --- |
| GET `/run-batches/{batchId}` | 批次状态、各 Run 摘要、总门禁状态及评审链接 |
| GET `/runs` | 筛选 `q, status, quality, trigger, environmentId, siteId, journeyId, browser, runnerArch, from, to`。状态与质量支持逗号分隔的枚举列表。任务列表项附带 `matrix` 和 `progress`，按 `browser` 筛选时返回包含该浏览器的任务，节点统计仍涵盖该任务的全部矩阵实例 |
| GET `/runs/{runId}` | 版本、触发元数据、快照摘要、已解析的 `executionOptions`、节点统计、`variants`、`retryCount`、`timeoutReason`、更新时间 |
| POST `/runs/{runId}/cancel` | 发出取消意图，返回最新状态。终态不可改写 |
| DELETE `/runs/{runId}` | 管理员删除终态任务：需要 `rbac:write`、`run:read`、`run:cancel` 和 CSRF，返回 `{id, deletedAt}`；活动任务或归档未结束返回 409。软删除退出列表、看板、详情和报告，重复删除 404；保留审计与基线素材 |
| POST `/runs/{runId}/rerun` | 创建同一已发布快照的独立批次，记录 `previousRunId`，重新检查环境和权限。原试运行通过工作台新建 |
| GET / POST `/schedules`、GET / PATCH `/schedules/{scheduleId}` | `name, cron, timeZone, enabled, template`，其中 template 固定环境、旅程版本及矩阵。返回 `nextRunAt, lastPlannedAt, lastBatchId` |
| POST `/schedules/preview` | `cron,timeZone` 返回接下来 3 次计划时刻或 422 |
| POST `/schedules/{scheduleId}/trigger` | 使用当前策略修订立即运行，记录 `trigger=SCHEDULE, triggerMode=IMMEDIATE`，不移动下一计划时刻 |

Web 运行详情仅在非终态轮询，初始间隔 2 秒，退避至 10 秒。离开页面或任务终态停止轮询。取消与立即执行按请求响应反馈，继续跟踪实际状态。

重试次数为首次尝试之外的额外次数。节点详情返回 `attempts: [{attemptNo, status, startedAt, finishedAt, durationMs, timeoutMs, errorCode?, retryable}]`，顶层 `retryCount` 为该节点所有尝试的重试数。兼容旧记录时显示「未记录」。

### W7–W8 触发接入示例

执行基础路径为 `/api/v1`。准备关联受控站点的已启用环境和已发布旅程，以下请求中的 ID 由项目实例分配。

1. 具备 `token:manage` 和 `run:trigger` 的管理员调用 `POST /tokens`，使用会话 Cookie 和 `X-CSRF-Token`。API 权限设为 `["run:trigger","run:read"]`。CI 权限设为 `["ci:trigger","run:read"]` 并提供 `repository`。还需设置 `name`、`environmentIds` 和未来一年内的 `expiresAt`。把取到的 `data.secret` 保存到调用方的秘密配置。
2. 向 `POST /run-batches` 发送 `Authorization: Bearer …`、`Content-Type: application/json` 和唯一的 `Idempotency-Key`。使用相同令牌、幂等键及请求体重发，返回同一批次。请求示例如下。

```json
{
  "trigger": "CI",
  "mode": "STANDARD",
  "environmentId": "<环境 UUID>",
  "journeys": [{ "journeyVersionId": "<旅程版本 UUID>" }],
  "ci": {
    "repository": "openkylin/qa-fixture",
    "commitSha": "0123456789abcdef0123456789abcdef01234567",
    "ref": "refs/heads/main",
    "pullRequestNumber": 42
  },
  "matrix": {
    "browsers": ["chromium", "firefox", "webkit"],
    "viewports": [{ "id": "desktop", "width": 1440, "height": 900 }],
    "runnerArch": "x86_64"
  }
}
```

3. API 调用使用 `trigger: "API"` 并省略 `ci`。使用带 `run:read` 的原令牌读取 `statusUrl` 和对应 `/runs/{id}`。CI 批次另外返回 `gate: {id,status,ruleVersion,reviewUrl}`，调用方轮询到评审终态后可读取逐项结果和运行报告。

W7–W8 每批最多五条旅程及十八个矩阵实例。查询列表支持 `q, status, trigger, environmentId, journeyId` 及分页。取消和重跑使用会话权限，重跑要求幂等键。Cron 预览返回 `data.nextRuns`，编辑需要读取的 `If-Match` 修订。立即执行也要求幂等键，策略尚有活动批次时，新请求返回 409。排队、运行和单步超时可分别在任务详情中查阅。

## 节点、证据、基线和评审

| 方法与路径 | 请求或结果 |
| --- | --- |
| GET `/runs/{runId}/variants/{variantId}/steps` | 有序节点、状态、时长和尝试摘要。跳过节点用 `SKIPPED`。运行读取权限可查看 `qualityWarning` 和 `missingBaseline`，分别表示最近一次尝试是否还有质量异常、是否缺少已确认的基线。该次截图获批后，对应视觉告警解除。原始证据仍需证据读取权限 |
| GET `/runs/{runId}/variants/{variantId}/steps/{stepId}` | 运行快照中的步骤、已解析配置、失败原因、`attempts`、发现项、证据索引 |

节点详情包含快照、DSL 行号、状态、耗时、导航地址、失败原因和尝试。具备 `run:read` 和 `evidence:read` 的会话还可读取 `evidence[]`。每项按 `attemptNo` 关联检测规则、原运行的视觉结论和附件索引。`visualBaselineReview` 记录该次截图是否已作为基线获批（`APPROVED`）、获批后被替换（`SUPERSEDED`），或尚未获批（`null`）。运行实例的 `artifacts[]` 包含该实例 Trace。

| 方法与路径 | 请求或结果 |
| --- | --- |
| GET `/runs/{runId}/variants/{variantId}/steps/{stepId}/network` | 按 `attempt,statusGroup` 分页读取脱敏请求元数据和时间定位 |
| GET `/runs/{runId}/variants/{variantId}/steps/{stepId}/console` | 按 `attempt,level` 读取结构化、脱敏日志；`level,message,offsetMs`，新增可选 `source,category,url,line,column`，兼容旧记录 |
| GET `/artifacts/{artifactId}` | 权限检查后返回证据元数据和状态，含 `kind, sizeBytes, sha256, expiresAt, availability` |
| GET `/artifacts/{artifactId}/content` | 受控下载或短期签名读取。截图可内联，HTML／DOM 原文以文本或附件读取，Trace 以 ZIP 下载 |
| POST `/baselines/candidates`、GET `/baselines` | 基于有权限的运行截图创建候选，按页面、浏览器、视口查询历史 |
| POST `/baselines/{baselineId}/approve`、POST `/baselines/{baselineId}/reject` | 条件更新、记录原因与操作者，激活新版本或拒绝候选 |
| GET / POST `/gate-rules`、GET / PATCH `/gate-rules/{ruleId}` | 每个 `repository` 绑定一条可版本化规则，创建时固定仓库。规则字段为 `name, enabled, requiredJourneyIds, requiredChecks, maxWarningCount, maxDurationMs, requireApprovedVisualBaseline`。编辑需 `If-Match: "r版本号"` |
| GET `/gate-reviews`、GET `/gate-reviews/{reviewId}` | 按仓库、PR、提交、批次查评审。结果 `PENDING | PASS | WARN | BLOCK | SKIPPED`。返回固定规则版本、观测值、要求值、逐项结论和证据链接 |

证据索引的 `availability` 使用 `AVAILABLE | NOT_CAPTURED | UPLOAD_FAILED | RESTRICTED | EXPIRED`。截图类型为 `SCREENSHOT_CURRENT | SCREENSHOT_FULL | SCREENSHOT_BASELINE | SCREENSHOT_DIFF`，其他类型为 `TRACE | DOM | DOM_DIFF | NETWORK | CONSOLE`。证据范围见 [数据模型](DATA_MODEL.md)。下载必须检查运行、实例、节点、尝试与证据之间的归属。

截图内容接口返回 `Cache-Control: private, no-cache`、`Vary: Cookie, Authorization` 和基于内容 SHA256 的 `ETag`。`If-None-Match` 相符可返回 304／空响应体；仍先执行权限、归属、可见性与有效期校验，不允许未登录、被撤权或过期证据借缓存读取。服务进程仅对图片使用最多 60 秒、合计 32 MiB 的短期内容缓存，日志及 Trace 不使用该缓存。

W9–W10 通过同源授权接口提供附件。请求 `?download=true` 可下载，Trace 始终作为 ZIP 附件，DOM 以纯文本提供。证据文件和结构化日志过期返回 410。日志支持 `attempt, offset, limit`，网络使用 `statusGroup=errors` 时仅返回请求错误及 HTTP 4xx／5xx，控制台支持 `level` 筛选。基线候选请求使用 `{artifactId}`，审批使用 `{reason}`，列表可按 `artifactId, pageUrl, browser, width, height, before` 筛选。所有写操作需要会话 CSRF 校验。

## 看板、报告与探针

| 方法与路径 | 结果 |
| --- | --- |
| GET `/dashboard/summary` | 旅程／站点计数、区间执行数、状态分布、通过率、平均耗时和按触发来源统计的最近 24 小时任务数 |
| GET `/dashboard` | 同一快照返回历史 `summary/trend`、当前 `currentHealth`、站点矩阵、各旅程／环境最新运行及筛选条件。具有 `catalog:read` 权限时附启用旅程的版本节点数、最新运行组合通过率及 `latestRunIds` |
| GET `/dashboard/sites` | 环境维度的站点状态、最近检查、响应耗时、样本量、失败摘要 |
| GET `/dashboard/trend` | 逐日或逐小时聚合，含样本数、通过率、平均耗时和规则失败类别 |
| GET `/runners` | 架构、受支持浏览器、容量、活动实例数、最近心跳和在线状态，供侧栏显示 |
| GET `/reports/quality?format=json` | 应用同一时间、时区、环境和架构筛选的质量周报 |
| GET `/runs/{runId}/report?format=html|json` | 运行报告，固定版本、矩阵、重试／超时及证据清单 |
| GET `/health/live` | 返回 200，`data.status` 为 `alive`，不访问外部依赖 |
| GET `/health/ready` | PostgreSQL 当前版本迁移已登记、Redis 响应 PING、MinIO 证据 Bucket 可访问时返回 200。任一失败返回 503，`error.code` 为 `DEPENDENCIES_NOT_READY` |
| GET `/openapi.json` | 当前已注册路由和响应 Schema |

就绪检查在 `data.dependencies` 或 503 响应的 `error.details.dependencies` 返回 `postgres`、`redis`、`minio` 的 `up`／`down` 状态。响应不含内部连接串或凭据。

看板和周报接受 `period=24h|7d|14d|30d` 或完整的 `from,to`，并支持 `timeZone,granularity,environmentId,runnerArch,q`。时间按运行创建时刻筛选，范围采用左闭右开。显式范围最长 31 天，小时粒度最长 7 天。搜索匹配运行、旅程和站点。`recentSiteId` 仅筛选涉及该站点的最近执行记录。记录按步骤标识去重。同一步骤在所有相关执行组合中均执行成功且无待处理的质量告警时计为通过。

看板及质量周报的通过率以筛选区间内结束的执行组合为分母，排除已取消的组合。仅执行成功且当前质量结论为 `PASS` 的组合计入分子。任务列表的 `progress.passed` 是执行成功的节点数，其中 `progress.warnings` 是有待处理质量告警的节点数，`progress.missingBaselines` 是待建立基线的节点数。交互式任务页和看板会应用基线审批结果。单次运行报告和 CI 门禁保留执行时的质量结论。

首页的当前健康率和待处理告警使用 `currentHealth`：按启用旅程与环境分组，各取截至 `to` 最新创建且已完成的 `PASSED/FAILED/TIMED_OUT` 运行，包含发布版本与版本试运行。运行中、排队、取消、已删除任务不覆盖上次结果，已停用或未运行旅程不进入当前健康分母。保留所选架构下该次运行全部浏览器／视口；全部执行和质量通过才计为健康。`passRate` 为健康旅程／环境数除以有结果旅程／环境数；`alertCount` 按存在质量告警或执行失败的旅程／环境计数；`categories` 同一次运行可计入多类。`runIds/alertRunIds` 供卡片跳转准确筛选，`recentRuns` 同样按最新运行去重。旅程健康条按其各环境最新运行的通过组合比例显示。当前健康不受趋势开始时刻 `from` 限制，仍遵循 `to,environmentId,runnerArch,q`。`summary/trend`、最近 24 小时次数和周报区间统计保留历史口径，旧告警不会被删除或改写。

站点矩阵按站点最近一次有观测的运行，汇总该运行涉及本站点的全部已结束节点与执行组合。执行失败显示 `FAILED`，缺少基线、视觉差异、规则告警或超过 SLA 显示 `DEGRADED`，全部通过才显示 `HEALTHY`，无观测显示 `UNOBSERVED`。不会用其他站点的告警代替本站点结果。`sampleCount`、`failedCount`、`warningCount` 为所选区间的节点观测量、执行失败量和执行成功但质量告警量，通过节点数等于三者相减。基线审批逐节点生效，仍有其他告警时保持告警。

`availabilityRate` 是当前区间节点执行成功率，包含执行成功但质量告警的节点，与综合质量状态分开显示。`linkIssueCount`、`a11yIssueCount` 是站点最近一次运行中按页面、规则代码及目标去重的链接异常和无障碍发现项数量，未采集时为 `null`。

服务端生成 HTML／JSON 报告。HTML 转义所有文本，证据链接走原授权接口。CI 令牌可读取自身提交批次的评审及运行报告，附件和受保护详情使用具备证据权限的网页会话读取。[执行与证据](EXECUTION.md) · [PR 与发布接入示例](API.md#ci-examples)

---

<a id="api-ci-guide"></a>

<a id="api-ci-guide-apici-触发与排队恢复"></a>

## API、CI 触发与排队恢复

2026-12-05。正式入口为 `http://127.0.0.1:5175/`。后端原已有 API／CI 路由，本次补齐管理页面、令牌管理、请求下载和完整联通验证。

自动测试和现场结果见 验证记录（本地归档：`logs/API_CI_VALIDATION_2026-12-05.md`）。

<a id="api-ci-guide-页面操作"></a>

### 页面操作

进入「任务调度与执行 → API / CI 触发」，选择环境和已发布旅程，创建或粘贴令牌后触发。API 令牌使用 `run:trigger`，CI 使用 `ci:trigger` 并绑定仓库，两者附带 `run:read`。令牌只返回一次，页面使用密码输入框和内存，不写入下载文件或浏览器持久存储；新建后可点击「查看令牌密钥」或「复制执行令牌」，离开页面后需要重新粘贴。

下方令牌表支持查看授权详情、撤销；管理员还可删除。详情返回名称、ID、范围、环境、仓库、创建及失效时间，不返回密钥。数据库只保存 SHA-256 哈希，即使管理员也不能恢复已丢失的密钥；应撤销后新建。删除立即撤销令牌并隐藏列表记录，历史任务和审计仍保留关联，不物理删除归属。

CI 需要实际仓库、40 位提交 SHA、分支或标签引用，可附 PR 编号。先在「CI 质量门禁」为同一仓库建立规则，选择必需旅程和检测要求。触发后界面跟踪执行与评审状态，可打开实际证据。没有规则时评审为 `SKIPPED`，不能当作门禁通过。

<a id="api-ci-guide-pr-评审和发布复用是什么意思"></a>

### PR 评审和发布复用是什么意思

同一份已发布 DSL、Runner、检查规则和报告契约可用于两类流水线事件：PR 提交或更新时检查待合并版本，发布分支或标签时检查待发布版本。CI 请求以 `ci.repository`、`commitSha`、`ref` 关联代码，可额外携带 `pullRequestNumber`；流水线读取门禁结果决定是否继续合并或发布。平台本身不负责合并代码或发布业务站点。

目前已实现受限令牌触发、幂等、执行跟踪、PR／提交上下文、版本化门禁和机器可读报告，并有本地 API／浏览器集成验证。Gitee 仓库仍在申请，尚未在真实 PR／Release 事件上完成端到端联通；平台也没有配置 Gitee Webhook 后自动回写 PR 状态的适配器。仓库获批后把下文命令接入其流水线，并用真实事件验收，才能确认远端复用闭环。

CI 上下文用于追溯提交，不会自动拉取、构建或部署该提交。要验证 PR 代码，流水线必须先部署该版本，再将执行环境地址指向预览站点。当前两个公开环境访问相同的线上站点，运行结果不能单独证明 PR 的代码已被部署和受测。

下载请求 JSON 后，可按「接入命令与请求预览」使用外部 API 或 CI。网络异常后重发同一请求，应保持相同幂等键，防止重复创建任务；主动重跑才使用新键。

<a id="api-ci-guide-第二个环境"></a>

### 第二个环境

新增 `community-ci`「CI 回归验收」，用于 PR／发布前回归，保留 `community-public` 日常公开巡检。两者共用核对过的公开站点和路径，均为 STAGING，只允许单个已发布旅程、Chromium、1440×900、单执行组合和来源限流。两个公开环境之间也不能同时运行旅程。

环境独立保存修订、基线和结果。新环境首次运行缺少基线时显示待建立基线，需审核截图后确认，不复制旧环境审批结论。公开数据初始化会创建 CI 环境，已有配置不覆盖。认证写入测试仍须另行部署隔离站点和账号。

<a id="api-ci-guide-外部流水线"></a>

### 外部流水线

将页面下载的 CI 请求保存为 `openkylin-request.json`，由流水线用实际事件信息更新 `ci` 中的仓库、SHA、引用和 PR 字段。令牌放入密钥变量 `OPENKYLIN_CI_TOKEN`，平台基址放入 `OPENKYLIN_API_URL`，执行：

```sh
node scripts/ci-quality-gate.mjs openkylin-request.json
```

API 基址为服务根地址，例如本机 `http://127.0.0.1:4300`，不附加 `/api/v1`。远端流水线须能连接部署后的 HTTPS API，本机回环地址只适合本机 Runner。脚本输出批次、规则版本、检查摘要及报告链接。

| 评审结果 | 退出码 |
| --- | --- |
| PASS、WARN | 0 |
| BLOCK | 1 |
| 请求失败、轮询超时、SKIPPED | 2 |

`OPENKYLIN_CI_TIMEOUT_MS` 为客户端总等待时限，默认 360000，可覆盖默认两次排队窗口、运行及轮询；自定义更长运行时限时也应相应调整。`OPENKYLIN_CI_IDEMPOTENCY_KEY` 可指定请求键。短暂网络失败及 HTTP 408／429／502／503／504 最多补试两次，保持原键和总截止时间；权限拒绝不重试。`OPENKYLIN_CI_ALLOW_SKIP=1` 可显式允许跳过，正式门禁建议保留默认值。详见 [CI 示例](API.md#ci-examples) 和 [API](API.md)。

社区仓库仍在申请，公开用户名为 `permanent1`。本机 API／CI 执行和门禁验证不代表已在真实 Gitee PR 上运行；获批后还需配置密钥、可达 API 和实际事件变量，完成远端验收。

<a id="api-ci-guide-超时说明"></a>

### 超时说明

截图的 `QUEUE_TIMEOUT` 是等待执行器超时，浏览器尚未领取任务。六个节点均跳过且无 Trace，意味着没有进入节点执行阶段，节点重试不会触发。历史结果保持原样。

迁移 `018_queue_retry.sql` 保存排队时限及补试次数。第一次排队到期为同一组合补投一次，重新等待原时限；再次到期才结束为 `QUEUE_TIMEOUT`。默认每次 60 秒，由 `JOURNEY_QUEUE_TIMEOUT_MS` 控制。等待中的旅程优先于下一条全局页面探测，继续遵守共享站点并发及限流。

节点启动后，可恢复的导航／网络异常按快照 `maxRetries` 退避重试，达到单次或整次运行限制后结束。节点详情展示 DSL 行、浏览器／视口、超时和重试上限、排队补试，以及每次尝试的状态、耗时和原因。

<a id="api-ci-guide-相关页面"></a>

### 相关页面

- 视觉 MATCH 时禁用更新基线，服务端候选创建返回 `409 BASELINE_UNCHANGED`，保留原基线；完整网页截图改为按钮样式。
- 编辑 DSL 改为按钮；有运行且具备证据权限时，点击最新状态打开对应运行证据。
- 审计每页 10 条，按游标读取；下载 UTF-8 BOM CSV 包含全部可读摘要，只导出字段名等元数据，不导出密码或令牌字段值。
<a id="api-ci-guide-2026-12-08-令牌详情交互补充"></a>

### 2026-12-08 令牌详情交互补充

执行令牌详情使用宽弹窗，管理员可完整查看、复制“令牌 ID”（UUID），非管理员的详情 ID 显示为星号，不提供 ID 复制按钮。管理操作继续按 `token:manage` 授权，管理员识别沿用 `rbac:write` 能力；界面遮罩不将资源 ID 当作认证密钥。

“令牌 ID”用于识别管理对象，不是 API 调用密钥。真正用于 Bearer 认证的是创建时返回的 `okexec_...` 密钥，只在当前创建会话内可查看／复制；服务器仍仅保存哈希，管理员无法从历史详情恢复密钥，遗失需撤销后重建。

---

<a id="ci-examples"></a>

<a id="ci-examples-ci-质量门禁接入"></a>

## CI 质量门禁接入

可在「任务调度与执行 → API / CI 触发」创建仓库／环境绑定令牌并下载实际请求。新增「CI 回归验收」环境供独立回归，详见 [触发指南](API.md#api-ci-guide)。CI 客户端默认总等待 360000 ms，短暂传输失败有限重试并保持同一幂等键。

在真实数据模式的「任务调度与执行 → CI 质量门禁」中，为仓库创建规则。通过 `POST /api/v1/tokens` 颁发绑定到同一仓库和目标环境的执行令牌，设置 `ci:trigger`、`run:read` 和有效期。流水线从秘密变量注入 `OPENKYLIN_CI_TOKEN`。其余字段取自实际提交和平台已发布旅程。[API 权限与令牌](API.md)

<a id="ci-examples-pr-评审示例"></a>

### PR 评审示例

以下示例用占位 UUID，接入时替换为隔离环境和发布版本。真实流水线应用当前构建的完整 SHA 和 PR 编号。`gateRuleId` 可选。省略时平台使用仓库当前规则。

```json
{
  "trigger": "CI",
  "mode": "STANDARD",
  "environmentId": "00000000-0000-4000-8000-000000000001",
  "journeys": [{ "journeyVersionId": "00000000-0000-4000-8000-000000000002" }],
  "ci": {
    "repository": "openkylin/community-platform",
    "commitSha": "0123456789012345678901234567890123456789",
    "ref": "refs/pull/42/head",
    "pullRequestNumber": 42
  }
}
```

保存为 `gate-run.json`，将 `OPENKYLIN_API_URL` 设置为平台基址。脚本提交请求、轮询批次和评审，并输出机器可读的批次 ID、评审地址、逐项结论和各运行报告地址。

```shell
node scripts/ci-quality-gate.mjs gate-run.json
```

<a id="ci-examples-发布示例"></a>

### 发布示例

在打标签后运行同一脚本。使用标签实际关联的 SHA，将 `ci.ref` 改为 `refs/tags/v1.0.0` 并省略 `pullRequestNumber`。同一请求默认有稳定的幂等键。需要重新运行时，显式设置新的 `OPENKYLIN_CI_IDEMPOTENCY_KEY`。

| 结果 | 退出码 |
| --- | --- |
| `PASS` 或 `WARN` | 0 |
| `BLOCK` | 1 |
| 评审超时、平台不可用，或 `SKIPPED` | 2 |
| 显式设置 `OPENKYLIN_CI_ALLOW_SKIP=1` 且结果为 `SKIPPED` | 0 |

PR 和发布请求形状、令牌归属、规则快照和退出码在本机受控环境验证。实际 Gitee 仓库的工作流配置、事件变量和权限需在仓库接入时验证。平台支持独立的执行和门禁状态。阶段验证（本地归档：`logs/W11-W12_VALIDATION.md`）
