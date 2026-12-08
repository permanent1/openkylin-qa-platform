# 运维与故障处理

相关章节：[贡献台账](#contributions) · [交付流程](#delivery) · [仓库材料](#repository-application)


A3升级应用013／014后重启API，Runner协议不变。管理员维护仓库与贡献，核验间隔30秒、远端失败不计确认贡献；无Token读取公开API，不能借此访问私有数据。数据及发布边界见 [A3](OPERATIONS.md#contributions) 与 [交付准备](OPERATIONS.md#delivery)。

持续巡检的启停、权限失效暂停、429 冷却、重试取消和 24 小时观察要求见 [A1 运维说明](EXECUTION.md#continuous-monitoring)。监测状态与综合质量分开，网络来源待确认时不据此判断社区站点故障。

全局页面巡检的清单审批、共享 URL 去重、限流、取消、失联处理及独立覆盖口径见 [A2 运维说明](EXECUTION.md#page-inspection)。升级应用迁移011、012后同时重启API和Runner。页面定时默认关闭；先验证一轮手动探测，再在对应环境选择不短于30分钟的周期。

本文面向完成部署后的维护者。先按 [部署](DEPLOYMENT.md) 验证环境与应用，再运行本手册中的操作。以 PostgreSQL 中的运行记录、审计和证据索引作为排障依据。

## 日常运行

- 每次发布检查 API 就绪、调度器心跳、Outbox 待投递、Worker 能力与负载、Redis 连接、PostgreSQL 和 MinIO 容量。确认受控样例的运行和导出。
- 日志至少带 `requestId, batchId, runId, variantId, stepId, attemptId` 中可用的字段。关联指标包括队列深度、排队耗时、超时和重试比例、站点限流、证据失败率及过期回收数。
- 不在健康检查、日志、报表或告警中输出令牌、Cookie、完整响应体和账号数据。调试日志也执行同一脱敏策略。
- 为受控站点、生产读路径及隔离认证环境分别配置频率和权限。调整并发、证据保留期、门禁或白名单应有审计记录。
- 证据保留期由环境策略控制。到期后先标记为已过期，后台清理对象，保留允许保留的运行摘要。审批中的基线候选及生效版本按独立保留策略管理。

## 分场景排障

| 表现 | 先核对 | 处理与复核 |
| --- | --- | --- |
| 列表长期 PENDING 或 QUEUED | Outbox 积压、Redis 连通、实例矩阵与 Worker 能力、站点配额 | 修复连接或补充 Worker，重投未确认事件。用原运行 ID 确认无重复实例 |
| 停在 RUNNING | Worker 心跳、运行时限、租约代数、浏览器进程 | 转入超时或恢复流程，释放配额。重复写入须受旧租约约束 |
| 定时任务未生成 | 时区、启用状态、策略版本、下一时刻、调度器状态 | 查看计划发生记录。停机期间过期时刻按策略记录跳过，通过立即运行补测 |
| CI 门禁失败 | PR／提交、固定规则版本、必需检查、缺失证据、实例状态 | 打开评审详情，区分真实阻断和平台故障。修复后新建运行，原评审留存 |
| 截图差异告警集中 | 浏览器／字体、渲染指纹、站点改版、动态区变化 | 使用同环境重跑并人工核对，确认后审批候选基线。避免批量覆盖旧基线 |
| Trace 或 DOM 不可读 | 权限、证据采集策略、索引状态、对象哈希、到期或上传失败 | 已过期时显示原因。上传异常检查对象存储与回收任务，在受控环境重跑 |
| 生产站点异常或压力升高 | 涉及站点、当前运行、调度频率、限流告警 | 暂停相关策略，停止新派发，按权限取消进行中任务。恢复时先用少量只读巡检验证 |
| 目标站点变更 | 入口、目标源、定位器和允许路径是否仍匹配 | 复核公开边界，发布修订后的旅程版本并更新 Cron 固定的版本。旧运行可追溯 |

## 发布与回退

1. 给发布包标注 Web、API、Runner 和契约版本，使用独立环境验证数据库迁移及受控回归。
2. 首先备份数据库与私有证据配置。评估未完成任务，必要时暂停触发并等待运行完成。可兼容时先迁移，再更换 API、调度器与 Worker。
3. 发布后检查 API 就绪、从最小矩阵执行一条旅程、读取证据并完成一次门禁轮询。确认调度策略逐步恢复。
4. 回退镜像前确认旧版本能够读取当前 Schema 和队列消息。若迁移不可逆，优先采用向前修复，回退或恢复须以已验证的备份和变更方案为准。

## 备份、恢复与权限交接

- 定期备份 PostgreSQL，按社区策略复制有效的 MinIO 对象和版本信息。恢复演练采用隔离环境和独立 Bucket，校验运行索引、对象哈希和访问控制。
- Redis 作为队列与执行协调层维护。队列丢失时由持久化运行状态、Outbox 和计划发生记录重建待派发作业。先排除仍活跃的旧 Worker，再重新投递。
- CI 令牌轮换按「发放新令牌 → 更新可信 CI → 复测 → 撤销旧令牌」执行。撤销成员的角色后要检查 API 及已有会话按策略生效。所有调试凭据与生产隔离。
- 验收交接包含部署配置示例、备份与恢复记录、站点责任人、可运行的社区旅程、RISC-V64 验证结果及仍待确认的公共目标。

### 隔离恢复演练

在已完成的 `verify:stage` 输出目录运行恢复脚本。依赖 `pg_dump` 和 `pg_restore`。目标需要允许建库；可通过 `W1316_RESTORE_DATABASE_URL` 指向有此权限的临时本机 PostgreSQL 实例，给源连接保留原权限。演练校验迁移、旅程、运行及证据索引的记录数，从当前可用的 Trace、截图与 DOM 各取一份，备份后恢复到独立 Bucket，核对字节数、SHA-256 和匿名拒绝状态。

```bash
npm run verify:restore -- test-results/w13-w16/<本次运行目录>
```

`restore.json` 记录恢复对象与校验值。备份、临时数据库和 Bucket 均保留以便复检，按部署环境的保留周期由维护者清理。备份包含开发账号数据和执行证据，需在可信环境保管。生产全量备份还需包含所有应保留的证据对象、配置和版本，而演练只抽检三类对象。W13–W16 验证（本地归档：`logs/W13-W16_VALIDATION.md`）

---

<a id="contributions"></a>

<a id="contributions-a3-贡献台账使用与接口"></a>

## A3 贡献台账使用与接口

入口：“资产环境与权限 → 开源贡献与交付”。当前公开用户名 `permanent1`，仓库仍在申请。系统不预置虚构仓库或提交；正式仓库确认后由管理员登记。

<a id="contributions-登记与核验"></a>

### 登记与核验

先登记仓库。仓库支持规范Gitee HTTPS地址，剔除.git后缀并统一大小写；不支持凭据、查询或任意域名。勾选管理员确认需说明依据，确认表示管理配置通过，不表示远端已存在或社区已经接收代码。

每项贡献填写公开作者用户名、类别、分支、阶段、40位SHA、Issue／PR／评审链接、时间、CI与docs文档路径。超过“计划中”阶段必须有完整SHA，PR／合并阶段必须有同仓库PR链接。CI状态为人工登记，不能当作已核验CI。用户名使用permanent1时，应与实际远端Commit作者匹配。

公开API核验只读取固定Gitee端点：仓库Commit、PR及必要时PR前100个Commit。要求所选仓库可读取该Commit、作者身份匹配、PR目标仓库及Commit归属匹配；不能核实的fork提交、私有仓库、缺失作者或超出列表范围保持“未能核验”，不会增加确认数量。当前不读取私有Token，也不自动创建／更新远端资源。

已推送／PR／合并统计仅纳入当前记录版本、当前已确认仓库版本下的VERIFIED结果；SHA及PR分别去重。手工声明与历史验证不混算。记录或仓库被编辑后重新核验；核验过程中配置变化时保留CONFIG_CHANGED历史并返回412。网络、限流、未找到、响应过大或格式异常不表示已提交／已合并。

每个记录核验至少间隔30秒。提供端点间至少1秒节奏、每请求5秒、总20秒、正文1MiB限制，拒绝HTTP跳转。当前单API进程执行该节奏；多副本部署需补分布式配额，不能将多实例当成同一配额。真实Gitee响应和访问策略仍需在仓库就绪后验证。

列表在前端每页7条，JSON导出包含完整台账、仓库、统计、生成时间及schemaVersion。导出本身不访问外网。历史保存快照与配置版本，查询返回最近100次核验；当前记录和导出不截断为1000条。大量数据后需增加服务端分页与流式导出。

<a id="contributions-权限与数据"></a>

### 权限与数据

读取／导出需catalog:read。仓库、贡献维护及核验由rbac:write管理员操作，写请求校验CSRF，编辑／核验要求If-Match。使用现有管理员维护权限，不隐式授予普通成员管理能力。审计保存操作者、字段名称和版本，不记录密码／Token。

迁移013增加贡献仓库、台账和核验历史，014增加仓库大小写无关唯一索引。当前库升级时若已手工写入大小写重复仓库，014将拒绝建立索引，应先由维护者核对归并，不能静默丢弃记录。

<a id="contributions-rest-api"></a>

### REST API

前缀 `/api/v1`，错误及ETag沿用平台契约。

| 路由 | 用途 |
| --- | --- |
| GET /contribution-repositories | 仓库配置 |
| POST /contribution-repositories | 登记，返回201、r1 |
| PATCH /contribution-repositories/:id | 完整配置更新，要求If-Match |
| GET /contributions | 记录、仓库及当前有效统计 |
| POST /contributions | 登记贡献，返回201、r1 |
| PATCH /contributions/:id | 完整贡献输入更新，核验失效，要求If-Match |
| POST /contributions/:id/verify | 空JSON正文及If-Match，只读核验 |
| GET /contributions/:id/verifications | 最近100次核验及版本 |
| GET /contributions/export | 完整JSON台账 |

Schema以packages/contracts/src/contributions.ts和OpenAPI为准。重复仓库或同仓库相同Commit返回409，错误证据422，旧版本412，核验过频429。来源参考：[Gitee公开API文档](https://gitee.com/api/v5/swagger)。

<a id="contributions-交付与待办"></a>

### 交付与待办

仓库申请见[仓库材料](#repository-application)，接收步骤见[交付流程](#delivery)，贡献指南为根目录CONTRIBUTING.md。LICENSE_STATUS.md说明许可证待确认；CHANGELOG是本地未发布记录。专项命令 `npm run verify:stage -- --a3 --strict-coverage`，完整回归命令保持不变；Windows测试不替代Linux／RISC-V64实测，仓库申请不等于已获批或已有贡献。

---

<a id="delivery"></a>

<a id="delivery-本地交付准备与社区接收"></a>

## 本地交付准备与社区接收

本项目当前没有Git历史，正式社区仓库、公开作者及LICENSE待确认。工具生成的是可检查源码目录，不自动推送、建PR或发布版本。

<a id="delivery-生成可检查目录"></a>

### 生成可检查目录

```bash
npm run typecheck
npm run build
npm run release:prepare
npm run release:prepare -- --out test-results/delivery/review-2026-12-02
```

默认仅检查。`--out`仅接受工作区内 `test-results/delivery/` 下的新目录；已有目录拒绝覆盖。复制选定源码／文档和开发环境样例，生成 `DELIVERY_MANIFEST.json`，包含SHA-256、字节数、排除项、生成时间及可获得的本地Git SHA／dirty状态。无Git时记录null，不制造提交。

排除node_modules、dist、coverage、运行证据、数据库备份、实际环境文件、申请书PDF／Word及未选择二进制。符号链接不跟随；高置信度Token和私钥模式命中时停止，错误只显示路径与规则，不输出凭据值。扫描不能替代人工审查和社区扫描器，尤其需复核自定义格式的凭据与个人数据。

清单哈希验证复制时文件未变化；它不是数字签名，也不证明社区已经接收。没有LICENSE或Git时会报告待办；当前仍可生成目录用于维护者审查，不能宣称正式发布就绪。依赖通过package-lock锁定，接收者执行npm ci；依赖许可和社区许可证必须由维护者复核。

<a id="delivery-社区接收流程"></a>

### 社区接收流程

清单只保留排除原因与数量，不携带被排除的个人申请文件名。交付副本中的Markdown私有申请书链接替换为本地参考材料说明，避免文件被排除后仍泄露姓名或编号；原工作目录不改。清单的sha256对应交付副本，sourceSha256对应本地原文，用于发现复制期间变化。

1. 完成docs/OPERATIONS.md#repository-application待填项，由负责人取得实际仓库与贡献流程。
2. 在干净克隆中迁入审查通过的文件；保留远端历史与LICENSE，使用功能分支。
3. 在目标部署环境重新验证，关联真实Commit与CI链接。仓库现有CI优先；`.github/workflows/stage-verification.yml`供GitHub Actions使用，Gitee需按社区设施转换／接入，不能声称已经在Gitee运行。
4. 按功能提交PR并跟进评审。批准和合并由社区维护者操作；将真实SHA、PR、评审及合并证据登记到贡献台账。
5. 最终版本说明包含CHANGELOG、需求映射、复现命令、覆盖率、迁移和实测架构。RISC-V64、Linux及长期监测待验项如实保留。

---

<a id="repository-application"></a>

<a id="repository-application-社区仓库申请材料待确认"></a>

## 社区仓库申请材料（待确认）

项目：面向openKylin社区基础设施的自动化质量测试平台；题号267180092。

定位：以角色旅程及独立页面巡检，持续验证社区公开只读服务。提供资产／权限、版本化DSL、Playwright矩阵、重试／限流、四类规则、截图与Trace、看板与CI门禁。

拟接收组织：openKylin社区。题目参考地址为 `https://gitee.com/openkylin/community-platform`，当前未核实为可提交成果仓库；实际组织、仓库名称、分支保护与Maintainer由导师／社区确认。

| 申请项 | 内容／待办 |
| --- | --- |
| 提交人／公开用户名 | `permanent1`（用户提供）；仓库申请中，未推断为已经提交代码 |
| 维护人 | 待导师与社区指定，明确合并权限与后续维护责任 |
| 技术栈 | TypeScript、React、Vite、Fastify、PostgreSQL、BullMQ／Redis、Playwright、MinIO |
| 目录 | apps/web、apps/api、apps/runner、packages/contracts、fixtures、scripts、docs |
| 建议许可证 | MulanPSL-2.0，以正式仓库LICENSE及社区确认结果为准 |
| 演示 | 本地正式版5175；独立演示 `/?mode=presentation`，不将127.0.0.1地址当作公网地址 |
| 已有资产 | 10项社区资产、11条角色旅程、56个唯一节点；A2另有18个唯一批准页面 |
| 测试证据 | logs/A1_VALIDATION.md、A2_VALIDATION.md与A3_VALIDATION.md；实际报告由对应命令重新产生 |
| 架构验证 | Windows x86_64已验证；Linux／RISC-V64实机与社区CI待补验 |
| 凭据／数据 | 提交源码与复现文档；不含实际环境文件、数据库、账号数据及运行证据二进制 |

建议分PR交付：①基础服务与契约；②资产／DSL／执行；③证据／门禁／看板；④持续监测与页面巡检；⑤贡献台账与交付文档。实际PR应遵守仓库现有历史和维护者拆分意见，不将此列表计为已提交PR。

申请时提供README、架构、部署与测试入口、可检查交付清单。待确认仓库后用干净克隆建立功能分支，执行社区要求的检查，再提交可审核PR。此文件只是申请草稿，尚未向社区发送。
