# 数据模型与迁移约定

迁移013增加contribution_repositories、contributions、contribution_verifications；014按规范仓库身份去重。人工登记、远端核验快照和当前统计分开，详见 [A3](OPERATIONS.md#contributions)。

迁移 `011_page_inventory` 增加 `page_inventory`、`page_probe_jobs`、`page_probe_items`、`page_probe_schedules`，固定配置快照与本轮分母，独立于角色旅程。`012_unique_page_urls` 为未排除条目建立环境＋规范URL唯一索引，将已有重复项保留为排除，不改历史任务快照。说明见 [A2](EXECUTION.md#page-inspection)。

迁移 `010_monitoring` 增加巡检策略、配置快照观测、故障恢复事件及步骤退避时间，唯一约束和状态语义见 [A1 数据说明](EXECUTION.md#continuous-monitoring-数据与接口)。

PostgreSQL 保存业务记录、关联、摘要和审计，MinIO 保存体量较大的受控证据。Redis／BullMQ 承担排队和 Worker 协调。运行状态和历史查询以 PostgreSQL 为准。

## 实体关系

```mermaid
erDiagram
    JOURNEY ||--o{ JOURNEY_VERSION : publishes
    ENVIRONMENT ||--o{ ENVIRONMENT_REVISION : versions
    RUN_BATCH ||--|{ RUN : contains
    RUN ||--|{ RUN_VARIANT : expands
    RUN_VARIANT ||--|{ STEP_RUN : executes
    STEP_RUN ||--o{ STEP_ATTEMPT : retries
    STEP_ATTEMPT ||--o{ FINDING : emits
    STEP_ATTEMPT ||--o{ ARTIFACT : records
    RUN_BATCH ||--o| GATE_REVIEW : evaluates
    GATE_RULE ||--o{ GATE_RULE_VERSION : versions
    VISUAL_BASELINE ||--o{ BASELINE_VERSION : versions
```

所有对外可变业务表保留 `created_at, updated_at, revision`。业务对象使用不透明 ID，显示用的 slug 或执行号独立保存。时间为 `timestamptz`，时长以整数毫秒保存，百分率用基点表示，例如 2.41% 为 241 bps。自然业务约束通过唯一键表达。

## 资产、权限和配置

| 表或聚合 | 核心字段与约束 |
| --- | --- |
| `sites` | `slug` 唯一。多个平台可共享 origin，以不同资产 ID 和精确路径区分。另存名称、设施分类、责任团队、启用状态、只读路径、探针、SLA 与站点限额。停用记录供历史引用 |
| `environments` / `environment_revisions` | 环境标识、类型、当前修订；修订保存站点 origin 映射、域名模板、非秘密变量、凭据引用、时区和默认执行值 |
| `users`、`roles`、`user_roles`、`role_permissions` | 唯一身份发行者与 subject 组合，角色和权限的多对多关系。修改时保证仍有可登录管理员 |
| `developer_sessions` | 仅开发登录使用，保存会话令牌哈希、关联成员、CSRF 令牌和有效期 |
| `service_tokens` | 哈希、短前缀、权限、仓库、目标环境、到期和撤销时间。明文仅发放一次 |
| `execution_defaults` | 全局默认执行值及修订号，变更不更新已有运行 |
| `audit_events` | 操作者、权限来源、资源、动作、请求 ID、变更字段名、前后修订号和时间。与业务修改同事务提交 |

环境修订的 `site_origins` 只保存已审核的具体映射。站点默认值和允许域策略可调整，执行时读取固化快照并受当前安全禁用状态约束。授权访问历史记录与当前能否重跑分开判断。

`008_shared_platform_origin` 删除 `sites.origin` 唯一约束，用于官网域名下的 SIG、活动、构建、生态和镜像平台。公开策略仍按登记的 slug、origin 和精确路径校验。导航及链接检测匹配 origin 与路径，请求限流继续按 origin 共用。

`002_catalog_auth` 初始化全局默认值、四类角色并为 W1–W2 阶段可能存在的环境补齐当前修订。原有站点标识保留，缺少来源的站点待管理员补录。成员与角色修改串行核对至少一个可登录身份具备 `rbac:write`，失败时整次事务回滚。

## 旅程、运行和证据

| 表 | 主要字段或关系 |
| --- | --- |
| `journeys`、`journey_drafts` | 旅程标识、名称、角色、状态、当前版本。草稿保存格式、可编辑原文、基准版本和修订号 |
| `journey_versions` | `journey_id + version` 唯一，`schema_version, source, format, source_sha256, semantic_sha256, author, notes, published_at`。发布后不可变 |
| `run_batches` | 触发来源、调用者、仓库／提交／PR、创建时间、幂等键或计划时刻，关联多条 Run |
| `runs` | 关联批次、旅程版本或草稿快照。保存名称、角色、环境修订、站点与默认值摘要、计划和哈希、模式、状态、质量、节点统计、起止时间 |
| `run_variants` | `run_id + browser + viewport_id + runner_arch` 唯一，固定视口尺寸。保存 Worker 实际版本、架构、镜像指纹、状态、租约代数、心跳和失败原因 |
| `step_runs` | `variant_id + step_id` 唯一，保存顺序、站点、最终 URL 的脱敏值、节点状态、耗时与已解析的重试和超时 |
| `step_attempts` | `step_run_id + attempt_no` 唯一，从 1 开始。保存时段、状态、失败分类、可重试性、浏览器执行上下文 |
| `findings` | 连接尝试，保存规则 ID 和版本、类别、严重度、消息、允许的节点位置和观测值。运行级门禁引用发现项 ID |
| `artifacts` | 连接实例，节点证据再连尝试。类型、对象键、大小、SHA-256、脱敏等级、可用状态和到期时间。读取需验证所有归属 |

`run_variants` 一行对应一个独立执行组合，运行详情的数据不能跨组合复用。整体重跑生成新批次，保留 `previous_run_id`；一次运行中的节点重试增加 `step_attempts`。网络请求和控制台事件以按尝试列出的结构化 JSON 证据保存，允许 API 分页读取。常见查询使用运行创建时间、环境、旅程版本、触发源、状态与浏览器组合索引。

迁移 `003_journey_execution` 增加旅程、版本、草稿、运行批次、运行、矩阵实例、步骤、尝试、Outbox 和幂等记录。第三阶段批次只有一个运行与实例。历史节点读取固定快照中的数据。发布版本的原文、编译内容和哈希在后续发布时保留。Outbox 与创建运行同事务写入，Runner 通过实例 ID 去重，并要求匹配租约才能写尝试或终态。

迁移 `005_execution_evidence` 将规则、视觉、网络和控制台结果以 JSONB 保存到 `attempt_evidence`，主键指向对应的步骤尝试。附件索引保存在 `artifacts`，二进制及可下载文本保存在私有对象存储。每个基线候选保存来源截图及可用 DOM 快照。批准时按运行创建时刻确定比较版本，执行结果单独记录采用的基线 ID 和像素差异率。

## 调度、门禁和基线

| 表 | 核心规则 |
| --- | --- |
| `schedules` | Cron、时区、版本化任务模板、启用、`next_run_at, last_planned_at, last_batch_id`。模板固定环境 ID、发布版本 ID 与矩阵 |
| `schedule_occurrences` | `schedule_id + planned_at` 唯一，记录策略修订、是否跳过和创建的批次 |
| `outbox_events` | 与批次／实例同事务写入。保存队列化动作、引用、尝试与投递状态，失败可再投递 |
| `idempotency_requests` | 主体 + 路由 + 客户端键唯一，存请求哈希和原批次引用。保留期至少覆盖 CI 的最大重试窗口 |
| `gate_rules` / `gate_rule_versions` | 一个规则多版本，版本包含启用、必需检查、允许告警、总耗时及阻断条件 |
| `gate_reviews` | 一批次最多一个最终门禁结论，以运行观测值和固定规则版本生成。逐项评估保存要求、观测值和结论 |
| `visual_baselines` / `baseline_versions` | 逻辑键为站点、页面标识、环境、浏览器、视口和渲染指纹。一个逻辑键最多一个已激活版本，存候选来源及审批记录 |

候选基线按审批条件更新当前指针，旧运行仍保存当时的基线版本与差异。对于保留期内的历史运行，若对应对象已依法或按策略清理，保留可用状态、分类和摘要供解释。

## 状态与事务

`018_queue_retry` 为 `run_variants` 增加 `queue_retry_count`（0–1）和 `queue_timeout_ms`（保存原排队时限）。首次到期重置同一实例的期限和 Outbox 投递时间，再次到期才标记超时并跳过未启动节点；不增加节点尝试，不覆盖历史终态。

`015_run_deletion` 增加 `runs.deleted_at/deleted_by`，仅允许终态任务软删除，两个字段同时为空或同时有值。读取任务、批次、旅程最新结果与看板时排除已删除任务，已删除批次的相关门禁评审不再公开显示；监测观测保留历史摘要但不再提供被删运行入口。视觉基线关联素材及审计留存，证据索引仍保留，未被基线引用的已删任务证据不再提供下载。删除与完成使用相同父批次锁防止竞争。

- 创建批次、Runs、矩阵及 Outbox 在一个事务内完成。数据库唯一约束同时处理重复 HTTP 请求、计划时刻重放和并发发布。
- Worker 领取后用租约代数和状态条件更新。写终态、步骤或证据前核对租约，过期结果不得覆盖已提交的记录。取消和完成竞争时，采用已合法提交的终态。
- 对象先上传临时键并校验，才将索引标为可读取。索引提交失败时由清理任务回收孤立对象。保留期任务先转换索引状态，再回收对象。
- 迁移按「增加结构 → 填充与验证 → 应用切换 → 清理旧字段」推进。首次上线应能从空库迁移，既有库升级使用带现有数据的集成测试。恢复与回滚参见 [运维](OPERATIONS.md)。
