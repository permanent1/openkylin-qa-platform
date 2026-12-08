# openKylin 社区基础设施自动化质量测试平台

面向官网、文档、论坛、统一身份、CLA、SIG 和下载等社区服务的质量管理控制台。可本地预览五个管理页面，也可运行 API、浏览器执行器和受控双站点，检查实际任务、证据与门禁结果。

## 本地运行

使用 Node.js 22.12+（22.x）或 Node.js 24+，在项目根目录运行：

```bash
npm ci
npm run dev
```

打开终端显示的 Local 地址，默认是 [http://127.0.0.1:5175/](http://127.0.0.1:5175/)。端口被占用时会报错，避免启动到另一个地址。如 PowerShell 的执行策略拦截 `npm.ps1`，使用 `npm.cmd ci` 和 `npm.cmd run dev`。

改动页面后，Vite 会更新浏览器。执行 `npm run typecheck` 检查 TypeScript 入口和配置，执行 `npm run build` 可生成 `apps/web/dist/`，构建后可运行 `npm run preview`。

## 调整界面

| 内容 | 位置 |
| --- | --- |
| 五个页面、导航和示例数据 | [OpenKylinPreview.jsx](apps/web/src/preview/OpenKylinPreview.jsx) |
| Tailwind 入口和后续全局样式 | [styles.css](apps/web/src/styles.css) |
| React 挂载入口 | [main.tsx](apps/web/src/main.tsx) |
| 初始设计参考 | [ui-reference/openkylin.tsx](ui-reference/openkylin.tsx) |

首页默认使用数据库中的站点、旅程与执行记录。[正式版](http://127.0.0.1:5175/) · [演示版](http://127.0.0.1:5175/?mode=presentation)。兼容 `/?mode?=presentation` 和旧的 `/?mode=preview`。演示操作使用独立示例状态。

## 本地数据模式

API／CI 触发入口：任务调度与执行 → API / CI 触发。可创建和撤销执行令牌、下载请求、跟踪任务及门禁。新增「CI 回归验收」环境，与日常巡检分别保存基线。见 [接入与超时说明](docs/API.md#api-ci-guide)。

持续巡检与恢复入口：任务调度与执行 → 持续巡检与恢复。支持有限重试、定时巡检、连续失败确认和恢复事件，详见 [A1 使用与接口](docs/EXECUTION.md#continuous-monitoring)。A1 专项可运行 `npm run verify:stage -- --a1 --strict-coverage`，其覆盖率阈值针对 A1 新增模块。

全局页面巡检入口：任务调度与执行 → 全局页面巡检。维护旅程之外的页面清单，人工审批后执行 HTTP／核心页浏览器检查，支持链接及 Sitemap 候选发现、定时、取消和独立覆盖分母。见 [A2 使用说明](docs/EXECUTION.md#page-inspection)；专项验证 `npm run verify:stage -- --a2 --strict-coverage`。

开源贡献入口：资产环境与权限 → 开源贡献与交付。登记真实仓库、Commit／PR和评审证据，区分人工声明与公开核验，支持历史及JSON导出。仓库申请中，公开用户名permanent1；见 [A3使用说明](docs/OPERATIONS.md#contributions)、[贡献指南](CONTRIBUTING.md) 和 [交付准备](docs/OPERATIONS.md#delivery)。`npm run release:prepare`默认只检查，指定新输出目录后生成可审查交付清单，不自动发布。

初始化本地账号后，打开 Web 首页即可查看质量看板、运行证据、HTML／JSON 报告和 CI 门禁评审。`/?mode=live` 仍可直接访问。社区站点和旅程可使用 `--community-public-only` 选项初始化。[本地启动](docs/DEPLOYMENT.md) · [社区旅程](docs/COMMUNITY_PLATFORMS.md#journey-coverage)

`npm run verify:stage -- --strict-coverage` 执行受控矩阵和覆盖率检查。公开只读验收使用单独的 `--public` 选项。当前登记 10 项社区资产、11 条旅程和 56 个节点，详见 [平台清单与健康判定](docs/COMMUNITY_PLATFORMS.md)。验收使用隔离数据，命令和实际结果见 W13–W16 验证（本地归档：`logs/W13-W16_VALIDATION.md`） 与 [测试说明](docs/TESTING.md#阶段验证命令)。

## 第一阶段 API

项目已提供共享 HTTP Schema、Fastify 健康检查与 OpenAPI、PostgreSQL 初始迁移、MinIO 证据 Bucket 初始化和双站点浏览器冒烟测试。从 [第一阶段本地启动](docs/DEPLOYMENT.md#第一阶段本地启动) 配置依赖、初始化及运行 API。实测环境和容器、架构待验证项见 第一阶段验证记录（本地归档：`logs/W1-W2_VALIDATION.md`）。

## 项目结构

| 目录 | 职责 |
| --- | --- |
| `apps/web` | 可运行的 React 管理端 |
| `apps/api` | Fastify 健康检查、OpenAPI、数据库迁移、资产配置、角色权限和审计 |
| `apps/runner` | BullMQ 投递、受控浏览器矩阵执行与步骤结果 |
| `packages/contracts` | 共享 TypeScript 类型和 HTTP Schema |
| `fixtures` | 两个受控站点和三种浏览器的冒烟测试 |
| `docs` | 核心需求、设计、接口、部署与使用文档，见 [文档导航](docs/README.md) |
| `logs` | 本地开发过程、阶段验证和参考附件归档，已由 Git 忽略 |

后续开发参考 [AGENTS.md](AGENTS.md)、[架构文档](docs/ARCHITECTURE.md) 和 [开发路线](docs/PLAN.md#development-roadmap)。
