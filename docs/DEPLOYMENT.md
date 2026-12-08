# 部署与本地复现

当前可运行前端预览、Fastify API、调度器、受控 Runner、质量看板和 CI 门禁。生产端到端部署按 [开发计划](PLAN.md) 验收。

## 当前前端预览

在根目录使用 Node.js 22.12+（22.x）或 Node.js 24+，安装锁定依赖并启动。若 PowerShell 拦截 `npm.ps1`，用 `npm.cmd` 执行同样命令。浏览器打开 Vite 输出的本地地址。

```bash
npm ci
npm run dev
npm run typecheck
npm run build
```

## 完整平台拓扑

当前 Web 首页 `http://127.0.0.1:5175/` 默认进入正式数据库模式。演示入口为 `http://127.0.0.1:5175/?mode=presentation`，兼容 `/?mode?=presentation` 与旧的 `/?mode=preview`。仅登记社区公开站点时，在 API 和 Runner 的环境中设置 `COMMUNITY_PUBLIC_ENABLED=1`，执行 `npm run db:seed --workspace=@openkylin/api -- --community-public-only`。该选项初始化账号、补齐平台资产及环境来源映射，并发布缺少的旅程版本。已发布版本和历史运行不被覆盖。当前清单包含 8 个导航平台及 CLA、统一身份 2 个补充资产，详见 [平台清单](COMMUNITY_PLATFORMS.md)。

| 服务 | 职责 | 连接 |
| --- | --- | --- |
| `web` | 静态构建，生产反向代理同源的 `/api/v1` | 浏览器只访问 Web 入口 |
| `api` | Fastify、鉴权、资产、旅程、运行查询 | PostgreSQL、Redis、MinIO |
| `scheduler` | 当前作为 API 进程中的维护循环，推进定时策略、Outbox 和超时 | PostgreSQL、Redis |
| `runner` | Playwright Worker，按能力匹配浏览器和架构 | Redis、结果库、MinIO、经批准的目标站点 |
| `postgres`、`redis`、`minio` | 业务记录、队列协调和证据对象 | 私有网络及持久卷 |
| `fixture-home`、`fixture-docs` | 本地和 CI 的受控双站点 | 只启用于开发与测试 |

前端接入 API 后，本地通过 Vite 开发代理或同源反向代理访问 API。生产只公布 Web／API 反代地址，存储和调度服务走私有网络。Runner 与控制面可分开部署，通过受控网络访问内部依赖。API 存活与就绪分别使用 `/api/v1/health/live` 和 `/api/v1/health/ready`，Worker 通过心跳报告能力。

## 第一阶段本地启动

需要 Node.js 22.12+（22.x）或 24+、npm 和支持 Linux 容器的 Docker Compose。首次运行将根目录的 `.env.example` 复制为 `.env`。已有 `.env` 时，核对当前连接配置后再启动。示例值仅用于本机开发。

在项目根目录执行以下命令。MinIO 开发镜像从固定上游源码版本构建，首次构建会下载 Go 模块。数据库迁移和证据 Bucket 初始化均支持重复执行。

```bash
npm ci
docker compose config -q
docker compose up -d --build --wait postgres redis minio fixture-home fixture-docs
npm run db:migrate
npm run storage:init
npm run dev:api
```

另开终端，在浏览器或用 `curl` 检查 `http://127.0.0.1:4300/api/v1/health/live`、`http://127.0.0.1:4300/api/v1/health/ready` 和 `http://127.0.0.1:4300/api/v1/openapi.json`。依赖初始化完成时，两项健康检查均应返回 HTTP 200。受控官网位于 `http://127.0.0.1:4175/`，文档位于 `http://127.0.0.1:4176/`。以下命令可重复检查接口契约和浏览器跨站导航。

```bash
npm run test:foundation
npm run browsers:install
npm run test:fixtures:browser
```

Windows 开发机也可使用本机 PostgreSQL、Redis 兼容服务和 MinIO。将 `.env` 的 `DATABASE_URL`、`REDIS_URL` 及 S3 配置指向隔离开发实例，启动三个依赖后沿用迁移、Bucket 初始化和 API 命令。用 `npm run dev:fixtures` 在另一个终端启动两个受控站点，并运行同一套浏览器验证。详见 Windows 联调记录（本地归档：`logs/W1-W2_VALIDATION.md`） 与 Linux 容器补验（本地归档：`logs/W13-W16_VALIDATION.md`）。

如需在 Windows 构建与 Compose 相同源码版本的 MinIO，使用 Go 1.24.8 或更高版本执行以下命令。将生成的可执行文件所在目录加入当前终端 PATH，或用绝对路径启动。在启动终端中分别把 `MINIO_ROOT_USER`、`MINIO_ROOT_PASSWORD` 设置为本地 `.env` 中的 `S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` 的值。

```powershell
go install github.com/minio/minio@RELEASE.2025-10-15T17-29-55Z
minio server ./minio-data.local --address 127.0.0.1:19000 --console-address 127.0.0.1:19001
```

用 `docker compose down` 停止容器并保留持久卷。原生运行的 API、Web 和受控站点可通过各自终端的 Ctrl+C 停止。

## 第二阶段资产与权限

准备隔离的本地开发库，沿用第一阶段的 PostgreSQL、Redis 和 MinIO 配置。在根目录的 `.env` 中设置 `AUTH_MODE=development`、`DEV_ADMIN_PASSWORD`、`DEV_VIEWER_PASSWORD`。示例账号是 `admin`／`123456` 和 `viewer`／`viewer-preview`。初始化会添加这两个账号、受控站点和三个开发环境，重复执行会保留已有账号与配置。生产环境初始停用。

```bash
npm ci
npm run db:migrate
npm run db:seed
npm run storage:init
npm run dev:api
```

另开终端执行 `npm run dev`，默认打开 `http://127.0.0.1:5175/` 正式入口，`/?mode=live` 也可访问。独立演示入口为 `/?mode=presentation`。Vite 将同源 `/api/v1` 代理到根目录配置的 `API_PORT`，默认为 4300。若设置 `APP_ORIGIN`，填入终端实际显示的 Web origin（包含端口）。

在专用测试库运行以下回归命令。用例会创建站点和成员，并验证临时授权与撤销。API 和 Web 使用非默认端口时，可设置 `W34_TEST_API_URL` 与 `W34_TEST_WEB_URL`。

```bash
npm run test:catalog:api
npm run browsers:install
npm run test:catalog:browser
```

## 第三阶段旅程与执行

沿用第二阶段的环境变量和依赖。先升级数据库，初始化受控站点和开发账号，并安装 Chromium。

```bash
npm run db:migrate
npm run db:seed
npm run browsers:install
```

Compose 已启动受控站点时可直接使用。Windows 原生运行可另开终端执行 `npm run dev:fixtures`。两个来源默认是 `http://127.0.0.1:4175` 和 `http://127.0.0.1:4176`。随后在三个终端分别执行 `npm run dev:api`、`npm run dev:runner`、`npm run dev`。Runner 使用与 API 相同的 PostgreSQL 库与 Redis 连接，需要 x86_64 Node.js。共享 Redis 的不同开发数据库应分别设置 `JOURNEY_QUEUE_PREFIX`。

进入 `/?mode=live`，在「用户旅程与 DSL」新建旅程并选「预发环境」。编辑器会提供双站点只读模板。点击「校验 DSL」「保存新版本」和「运行已发布版本」，从「任务调度与执行」查看版本、状态与真实节点。已经保存过且来源配置不同的预发环境，应在资产页核对两个受控站点的具体来源和允许路径。

在独立开发库执行 `npm run test:journeys:api` 和 `npm run test:journeys:browser` 可验证真实链路。使用自定义端口时分别配置 `W56_TEST_API_URL` 和 `W56_TEST_WEB_URL`。运行测试前停止对同一测试库的其他配置写入。详见 第三阶段验证记录（本地归档：`logs/W5-W6_VALIDATION.md`）。

## 第四阶段定时与矩阵执行

升级数据库迁移到 `004_scheduling_matrix`，运行 `npm run browsers:install` 安装三种浏览器，再重启 API 和 Runner。API 进程提供 Cron 与排队过期的定时循环。Runner 在启动时探测可用浏览器，并为每个已支持的浏览器注册对应队列。

`JOURNEY_QUEUE_TIMEOUT_MS` 默认 60000 毫秒，仅影响新提交的实例。建议升级前让 W5–W6 的队列排空，原运行记录及其步骤保持可查。打开 `/?mode=live`，进入「任务调度与执行」。独立验证方式见 第四阶段验证记录（本地归档：`logs/W7-W8_VALIDATION.md`），API／CI 触发请参照 [API](API.md#w7w8-触发接入示例)。

## 第五阶段检测与证据

升级数据库到 `005_execution_evidence`，执行 `npm run storage:init`，重启 API 和 Runner。两者使用同一个私有 Bucket 和相同的 S3 连接配置。Runner 需要对象读写权限，API 需要对象读取和 Bucket 就绪检查权限。更换浏览器运行镜像、字体或其他会影响渲染的配置时设置新的 `EVIDENCE_RENDER_ID`，使基线按新的渲染环境建立。

真实页面通过「任务调度与执行 → 查看证据」或侧栏「证据与缺陷中心」打开。历史运行继续显示已保存的节点，重新执行可生成新证据。第五阶段验证（本地归档：`logs/W9-W10_VALIDATION.md`）

## 第六阶段看板、报告和 CI 门禁

升级数据库到 `006_quality_gate`，再启动 API、Runner 与 Web。真实数据模式首页使用运行数据聚合。网页中的「任务调度与执行 → CI 质量门禁」支持配置规则和查看评审。旧批次保留原执行记录，第六阶段的新 CI 批次带有评审状态。

任务列表、节点证据和首页看板的当前质量结论依赖 `007_reviewed_quality`。更新版本后运行数据库迁移，再重启 API。该迁移创建用于读取审批结果的视图，单次运行报告和 CI 门禁继续读取执行时的结论。

运行新版 `fixtures/serve.mjs` 并显式导入首批社区旅程，即可在「社区旅程（受控预发）」环境进行演练。命令和公开业务入口见 [社区旅程覆盖](COMMUNITY_PLATFORMS.md#journey-coverage)。CI 可用本机执行器按 [PR 与发布示例](API.md#ci-examples) 读取门禁退出码及报告。

## 配置约定

W1–W2 使用的配置键已列在根目录 `.env.example`。其余键随对应模块落地。运行过程中的凭据由环境或挂载的密钥提供。

| 配置 | 用途 |
| --- | --- |
| `API_HOST`、`API_PORT`、`APP_ORIGIN` | API 绑定地址及端口，Web 允许源随真实接入实现 |
| `DATABASE_URL`、`REDIS_URL` | 持久化和队列连接，开发与生产各用独立凭据 |
| `S3_ENDPOINT`、`S3_REGION`、`S3_BUCKET`、`S3_ACCESS_KEY_ID`、`S3_SECRET_ACCESS_KEY` | S3 兼容证据存储，Bucket 默认私有 |
| `AUTH_MODE`、`OIDC_ISSUER`、`OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET` | 认证提供方。开发演示认证只能在绑定本机的开发配置使用 |
| `SESSION_SECRET` | 服务端会话保护，部署环境注入 |
| `SCHEDULER_ENABLED` | 调度循环开关，维护时可独立暂停 |
| `RUNNER_ID`、`RUNNER_BROWSERS`、`RUNNER_MAX_CONCURRENT` | Worker 能力与容量，CPU 架构按运行时检测 |
| `ARTIFACT_RETENTION_DAYS`、`ARTIFACT_MAX_BYTES` | 证据保留及大小上限，涉及社区环境由维护者确认 |
| `FIXTURE_HOME_ORIGIN`、`FIXTURE_DOCS_ORIGIN` | 双站点互跳使用的 IPv4 回环地址。API 与 Runner 使用同一组地址，受控样站在 Runner 所在主机监听对应端口。 |
| `COMMUNITY_PUBLIC_ENABLED` | API 和 Runner 同时设为 `1` 时才启用专用公开只读验收环境。日常部署保持关闭 |

会话凭据和受控站点测试凭据分开管理。目标站点白名单、只读路径与非秘密环境变量通过平台配置和审核。生产身份、Bucket 及令牌轮换参见 [运维](OPERATIONS.md)。

## 完整平台实现后的启动流程

1. 检查端口和锁文件，安装依赖。为开发环境准备 `.env`。
2. 启动存储和受控站点，运行数据库迁移一次，再初始化开发账号、环境和示例旅程。
3. 启动 API、调度器、Runner。等待 API 就绪与 Worker 心跳。随后启动前端。
4. 发起受控双站点旅程。查看版本、实例、节点日志和截图，使用 CI 服务令牌复测轮询和门禁。
5. 集成测试完成后关闭项目容器，保留开发持久卷。测试初始化及清空操作仅针对独立测试库。

开发 Compose 提供数据库、队列、存储及样站。应用进程在宿主机启动，调度循环随 API 启动。首次创建开发环境时由 `.env.example` 准备 `.env`。

```bash
docker compose up -d --build --wait postgres redis minio fixture-home fixture-docs
npm run db:migrate
npm run storage:init
npm run db:seed --workspace=@openkylin/api -- --community-journeys
npm run build
npm run browsers:install
```

在三个终端分别运行 `npm run start --workspace=@openkylin/api`、`npm run start --workspace=@openkylin/runner` 和 `npm run dev`。Linux 首次安装浏览器依赖可运行 `npx playwright install --with-deps chromium firefox webkit`。按 [测试与验收](TESTING.md#阶段验证命令) 复跑隔离矩阵与覆盖率。

生产改为 CI 构建镜像和静态资源。每个部署版本固定 Node.js、操作系统、浏览器及依赖版本，数据库迁移在放量前执行。Playwright 依赖包、浏览器二进制及容器中的版本须配套。参考 [Playwright Docker](https://playwright.dev/docs/docker)。

## RISC-V64 验证矩阵

| 验证层 | 建议部署 | 验证结果记录 |
| --- | --- | --- |
| Web | 在现有构建环境编译静态资源，在 RISC-V64 环境交付和访问 | 页面可访问、同源 API 可用、真实功能联通 |
| API／调度 | 在 RISC-V64 Linux 环境验证 Node.js、应用依赖、数据库客户端及调度 | 记录系统版本、Node.js、镜像架构和迁移结果 |
| PostgreSQL／Redis／MinIO | 有目标架构发行路径时单独验证，或先使用受控远程服务 | 记录实际架构及连接、鉴权、证据读写结果 |
| Runner | 先用已验证的 x86_64／arm64 浏览器 Worker | RISC-V64 控制端发布任务、远程运行、回传证据和门禁 |
| RISC-V64 原生 Runner | 在有可验证浏览器与依赖时另行验证 | 单独列出支持的浏览器、版本和失败项 |

Playwright 官方系统要求列出 Linux x86-64 和 arm64。RISC-V64 验收按两层记录，先验证 Linux 控制面及真实依赖，浏览器由独立的 x86_64 或 arm64 Worker 执行；原生浏览器另行验证。验收口径由导师和社区维护者确认。[Playwright 系统要求](https://playwright.dev/docs/intro#system-requirements)

2026 年 11 月 30 日核对了 Compose 使用的镜像清单。`postgres:16.15-bookworm`、`node:24-bookworm-slim` 和 MinIO 构建阶段的 `golang:1.24.8-bookworm` 均提供 Linux amd64，当前标签不提供 RISC-V64。RISC-V64 控制面采用目标架构的 Node.js，并连接已验证的独立依赖服务。容器镜像与浏览器运行结果单独记录。部署验收记录（本地归档：`logs/W13-W16_VALIDATION.md`）

在 RISC-V64 主机使用实际的 `riscv64` Node.js 运行 API。使用隔离的 PostgreSQL、Redis 和 MinIO，并与远程 Worker 使用相同库、队列前缀和 Bucket。开发账号与样例可在数据库所在机器初始化。Worker 在执行侧启动受控站点，并用同一组受控 URL 编译与执行旅程。登录和操作可通过 SSH 转发访问本机绑定的 API。运行 `npm run verify:control-plane`，保存主机架构、Node.js 版本和健康检查输出，再从此控制面发起受控执行和 CI 门禁，记录远端实例的实际架构及证据。

```bash
npm run verify:control-plane
W1112_TEST_API_URL=http://127.0.0.1:4300 W1316_RUNNER_ARCH=x86_64 W1316_RESULT_DIR=test-results/riscv64 node --env-file-if-exists=.env --test apps/api/test/community-journeys.integration.mjs
```
