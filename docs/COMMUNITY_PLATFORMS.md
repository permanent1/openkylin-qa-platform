# 社区平台、访问模式与健康判定

相关章节：[角色旅程与覆盖](#journey-coverage)


2026 年 12 月 1 日，按导航表补齐 8 个平台，保留 CLA 和统一身份作为补充资产，共 10 项。共登记 11 条只读旅程、56 个独立节点。[旅程定义](../fixtures/community-public.json) · [来源与路径白名单](../packages/contracts/src/community.ts)

2026 年 12 月 2 日重新核对全部登记路径与官网名称，当前名称和覆盖边界见下表，逐路径结果见 本轮站点核验（本地归档：`logs/SITE_AUDIT_2026-12-02.md`）。下文 12 月 1 日的执行与覆盖率结果为历史记录，不代表本轮新清单已在正式环境发布或完成 Runner 回归。

2026 年 12 月 3 日：论坛帖子会自行将 `/t/topic/170980` 改写为具体楼层地址。对照普通浏览器并验证 HTTP 200 后，增加该公开主题的 `/1`、`/2`、`/3` 三条精确只读路径；不放开其他主题或任意路径前缀。管理员仍可编辑路径，已发布 DSL 不自动改写。本轮按用户明确授权逐截图审核建基线，清理旧任务并重跑，见 采集验证（本地归档：`logs/CAPTURE_REPAIR_VALIDATION_2026-12-03.md`）。后文早期“不自动批准基线”等描述仅指当时未授权的操作。

## 访问入口

- 正式版 `http://127.0.0.1:5175/`，读取 API 和数据库中的资产、旅程、执行与证据。
- 演示版 `http://127.0.0.1:5175/?mode=presentation`，使用独立示例状态，演示中的修改不写入正式数据库。
- 兼容 `/?mode?=presentation` 和旧的 `/?mode=preview`。`/?mode=live` 仍进入正式版。
- 默认 Vite 端口为 5175，端口冲突时报错，避免自动切换端口造成入口混淆。

## 登记范围

| 平台 | 公开入口 | 对应旅程 |
| --- | --- | --- |
| openKylin 官网 | https://www.openkylin.top/index-cn.html | P01、P03、P04、P05、P09 |
| openKylin社区论坛 | https://bbs.openkylin.top/ | P04、P06 |
| openKylin文档平台 | https://docs.openkylin.top/zh/home | P01 |
| SIG 申请 | https://www.openkylin.top/sig/application-cn.html | P07 |
| 社区日程 | https://www.openkylin.top/dynamic/schedules.html | P08 |
| 开发者资源（软件包编译平台入口） | https://www.openkylin.top/developers/index-cn.html | P09 |
| 兼容适配 | https://www.openkylin.top/support/ | P10 |
| 系统下载（含镜像服务） | https://www.openkylin.top/downloads/index-cn.html | P11 |
| 开放麒麟CLA签署系统（补充） | https://cla.openkylin.top/ | P05 |
| openKylin统一用户中心（补充） | https://id.openkylin.top/login | P05 |

多个平台共用官网域名，以资产 ID、slug 和精确路径区分。迁移 `008_shared_platform_origin` 允许共享 origin，公开旅程按登记的 slug、origin、路径匹配，浏览器路由与链接检测同时匹配来源和路径。请求限流继续以 origin 作为键，平台拆分不会扩大同一来源的请求频率。

## 健康判定

原站点卡片遗漏了 `NO_BASELINE`，并只取最后一个节点，导致文档、论坛虽然缺少视觉基线，仍显示健康。现统一读取逐节点的审批后质量视图，汇总站点最近一次有观测运行中的全部相关节点和执行组合。

| 条件 | 站点状态 |
| --- | --- |
| 无已结束节点观测 | 暂无样本 |
| 有执行失败或超时 | 异常 |
| 缺少基线、视觉差异、检测规则告警，或最新请求超过 SLA | 告警 |
| 全部相关节点执行成功且无待处理告警 | 健康 |

卡片的通过节点数按当前筛选区间计算，扣除执行失败和执行成功但质量告警的节点。任务整体可能因其他平台告警而告警，本站点只根据自己的相关节点判定。审批一个截图只消除该节点对应的视觉提醒，其他规则告警继续保留。任务和看板应用审批结果，原始运行报告及 CI 门禁保留执行时结论。

## 实跑范围

新增 P07–P11 各 4 个节点，覆盖平台访问、页面标题、公开内容或入口可见性及路径。P08 自 v1.2.1 检查公开日程页中的筛选区，不将 API 被阻断后的空态解释为当前真实活动数据。P09 只检查官网开发页中软件包编译平台的公开链接，未深入访问编译服务，不提交构建。P10 检查兼容适配标题，不申请适配。镜像服务只读下载页及镜像说明，不下载 ISO，不代表所有外部镜像源已逐个检测。

初次验收采用 Chromium、1440×900、每来源每秒 1 次请求、单并发和零重试，当时页面脚本和子资源按只读策略阻断。后续已增加受控的 CSS、图片及字体加载，运行入口和采集策略修正见 页面采集说明（本地归档：`logs/COMMUNITY_RENDERING.md`）。原 11 条旅程、56 个节点的全量执行记录、截图和 Trace 继续保留。缺少基线和页面规则发现项如实显示告警，不自动批准基线。修订前的失败及版本保留供追溯。

本轮实跑结果位于 `test-results/community-platforms-10/community-public.json`，包含源码哈希、版本、逐节点终态及截图、Trace 编号。类型检查、构建与自动回归另行记录，公开执行成功不等于所有质量规则通过。

## 本轮验证结果

`npm run typecheck`、`npm run build` 均通过。公开旅程 P01–P11 最新一轮全部执行通过，P09 从官网进入同域名的构建平台路径，额外验证同源多资产的导航策略。正式版和演示版均在浏览器检查了 10 项资产、模式标识和页面布局。当前 10 项资产均为告警，与运行中未处理的质量提醒一致。服务就绪检查返回 200。

最终隔离回归目录为 `test-results/w13-w16/w1316_mx4clfkr_46736/`，`verification.json` 中各步骤退出码均为 0。

- 8 条受控旅程，3 种浏览器 × 2 个视口，共 48 个实例、288 次节点执行，通过。
- 10 项单元测试、7 项 API 集成测试、11 项页面测试，通过。
- 新增健康度集成测试验证未建基线告警、同站点其他节点仍有告警时保持告警、本站点审批后独立恢复健康。
- 本阶段 20 个运行时业务源文件的行覆盖率 **83.34%（6277/7532）**，分支覆盖率 70.78%，函数覆盖率 69.24%，80% 行覆盖率检查通过。

报告见该目录下的 `coverage-summary.json`、`coverage/` HTML 和 LCOV。此前一次采集因热更新混入不同源码版本，覆盖率检查失败，相关记录保留。最终报告在代码不变的条件下重新完整采集。构建仍有 Vite 主包体积提示。

---

<a id="journey-coverage"></a>

<a id="journey-coverage-社区只读旅程覆盖"></a>

## 社区只读旅程覆盖

W13–W16 新增六条公开只读旅程，共 36 个独立节点。节点通过实际 Playwright Worker 访问 openKylin 社区页面。受控旅程在本机双站点复现社区导航、断言及异常，用于多浏览器回归。两套覆盖分别统计。实跑记录见 W13–W16 验证（本地归档：`logs/W13-W16_VALIDATION.md`）。

角色工作台在原六条旅程上增加企业成员及高校成员模板，受控清单共八条旅程、48 个独立节点。原有模板角色在列表中按社区小白、社区爱好者和开发者展示，发布版本中的历史角色随原文保留。

<a id="journey-coverage-公开只读验收"></a>

### 公开只读验收

| ID / 版本 | 节点 | 设施 | 主要入口与核验内容 |
| --- | ---: | --- | --- |
| P01 v1.0.0 | 6 | 官网、文档 | 由官网导航进入文档，校验匿名页面标题与路径。[官网页面](https://www.openkylin.top/home_content/index-cn.html) · [文档平台](https://docs.openkylin.top/zh/home) |
| P02 v1.1.0 | 6 | 官网、下载 | 打开下载与镜像目录，核对版本区域和公开资源入口。2026 年 12 月 1 日按当前主标题“下载openKylin”更新断言。[下载中心](https://www.openkylin.top/downloads/os-cn.html) · [镜像列表](https://www.openkylin.top/downloads/mirrors-cn.html) |
| P03 v1.0.0 | 6 | 官网、SIG | 从官网进入 SIG 列表及加入说明，检查页面和公开链接。[SIG 列表](https://www.openkylin.top/sig/siglist-cn.html) · [加入说明](https://www.openkylin.top/sig/application-cn.html) |
| P04 v1.1.0 | 6 | 官网、论坛 | 从官网进入论坛，访问公开类别索引和新手入门版块。[论坛](https://bbs.openkylin.top/) · [版块索引](https://bbs.openkylin.top/categories) · [新手入门](https://bbs.openkylin.top/c/61-category/61) |
| P05 v1.0.0 | 6 | 官网、CLA、统一身份 | 访问 CLA 说明和统一身份匿名入口，核对页面标识。[CLA](https://cla.openkylin.top/) · [个人中心入口](https://id.openkylin.top/personal-center) |
| P06 v1.1.0 | 6 | 论坛、反馈 | 读取反馈版块及公开类别说明，核对标题和路径。[反馈版块](https://bbs.openkylin.top/c/69-category/69) · [反馈指引](https://bbs.openkylin.top/t/topic/170980) |

公开验收默认关闭。`npm run verify:stage -- --public` 在隔离的本机数据库 Schema、队列和证据 Bucket 启动验收，只处理固定 HTTPS 来源中列出的精确路径。每条旅程手动触发一个 Chromium 桌面实例，按来源限制为 1 请求／秒、单并发、零重试。匿名论坛页面在只读模式下使用服务端标题和固定公开地址核验。验证范围到公开页面读取和入口识别，包含的统一身份、CLA、反馈节点均止于公开入口。导入已有同标识旅程时保留旧版本与用户编辑，复测最新清单时使用新的隔离验收环境。[定义清单](../fixtures/community-public.json) · [路径白名单](../packages/contracts/src/community.ts)

<a id="journey-coverage-本机受控覆盖清单"></a>

### 本机受控覆盖清单

2026 年 12 月 1 日，当前运行环境已清除受控站点与测试旅程、执行记录和关联证据，替换为上方的社区旅程。下表供隔离的自动回归验证使用，当前工作台默认展示数据库数据。

| 旅程 ID / 版本 | 业务和局部范围 | 测试节点 ID | 公开来源 |
| --- | --- | --- | --- |
| J01 `community-home-docs` v1.0.0 | 官网、文档 | `j01-open-home`、`j01-home-main`、`j01-docs-entry`、`j01-open-docs`、`j01-open-guide`、`j01-guide-topic` | [社区官网](https://www.openkylin.top/) · [文档平台](https://docs.openkylin.top/zh/home) |
| J02 `community-release-download` v1.0.0 | 官网、版本和架构选择、镜像说明 | `j02-open-home`、`j02-downloads`、`j02-release-info`、`j02-architectures`、`j02-mirror-index`、`j02-mirror-checksum` | [系统下载中心](https://www.openkylin.top/downloads/os-cn.html) · [镜像站点推荐](https://www.openkylin.top/downloads/mirrors-cn.html) |
| J03 `community-sig-discovery` v1.0.0 | 官网、SIG 列表、公开贡献资料 | `j03-open-home`、`j03-sig-index`、`j03-sig-groups`、`j03-docs-sig`、`j03-sig-collaboration`、`j03-sig-guide` | [SIG 列表](https://www.openkylin.top/sig/siglist-cn.html) · [加入 SIG 公开说明](https://www.openkylin.top/sig/application-cn.html) · [社区公开 SIG 信息](https://gitee.com/openkylin/community) |
| J04 `community-forum-visit` v1.0.0 | 官网、论坛版块和公开话题 | `j04-open-home`、`j04-forum-index`、`j04-forum-categories`、`j04-forum-topic`、`j04-forum-article`、`j04-forum-return` | [官网首页区块](https://www.openkylin.top/home_content/index-cn.html) · [社区论坛](https://bbs.openkylin.top/) |
| J05 `community-cla-identity` v1.0.0 | 官网、CLA 协议公共介绍、统一身份入口 | `j05-open-home`、`j05-cla-entry`、`j05-cla-agreement`、`j05-cla-guide`、`j05-identity-entry`、`j05-identity-policy` | [CLA 公共页面](https://cla.openkylin.top/) · [官网公开指向的个人中心入口](https://id.openkylin.top/personal-center) |
| J06 `community-feedback-entry` v1.0.0 | 官网、论坛反馈分类、公开说明 | `j06-open-home`、`j06-feedback-entry`、`j06-feedback-index`、`j06-feedback-category`、`j06-feedback-guide`、`j06-help-entry` | [社区反馈版块](https://bbs.openkylin.top/c/69-category/69) · [反馈类别说明](https://bbs.openkylin.top/t/topic/170980) |
| J07 `community-enterprise-compatibility` v1.0.0 | 企业成员服务、生态适配、下载中心 | `j07-open-home`、`j07-enterprise-entry`、`j07-compatibility-entry`、`j07-verify-compatibility`、`j07-download-entry`、`j07-download-title` | 本机受控样例 |
| J08 `community-campus-resources` v1.0.0 | 高校频道、课程资料、论坛 | `j08-open-home`、`j08-campus-entry`、`j08-course-entry`、`j08-course-outline`、`j08-forum-entry`、`j08-forum-categories` | 本机受控样例 |

公开入口勘察涵盖可直接读取的官方资料。J01 从官方下载页确认了安装指南链接。J04 另核对了论坛类别和行为准则。J06 核对了反馈版块下的常见问题类别。SIG 页面包含动态内容，统一身份入口需要独立确认匿名访问行为。版本、节点、精确路径和完整参考入口收录在清单中。[社区旅程清单](../fixtures/community-journeys.json)

<a id="journey-coverage-受控演练"></a>

### 受控演练

在本机开发环境执行迁移并启动新版受控站点、API、Runner 和 MinIO。种子脚本创建「社区旅程（受控预发）」环境、补充两处本机受控资产的精确只读路径并发布缺少的旅程。重复执行会跳过已有同标识旅程，以保留用户编辑。

```bash
npm run build:api
npm run db:seed --workspace=@openkylin/api -- --community-journeys
node --test fixtures/community-journeys.test.mjs
node --env-file-if-exists=.env --test apps/api/test/community-journeys.integration.mjs
```

API 集成测试默认地址为 `http://127.0.0.1:4331`，可使用 `W1112_TEST_API_URL` 指向隔离的本机实例。用例执行全部八条旅程，按清单校验版本源码哈希、48 个独立节点和本机地址，并输出每条旅程的运行及实例 ID。可凭这些 ID 进入平台查看截图、Trace 和运行报告。

<a id="journey-coverage-隔离验收记录"></a>

### 隔离验收记录

2026 年 11 月 25 日在 Windows x86_64、Chromium 和「社区旅程（受控预发）」环境完成执行。六条旅程各通过六个节点，末节点截图的证据状态均为可用。以下运行和附件存放在本次隔离验收库，使用同一隔离服务且登录后可读取附件。

| 旅程 | 运行 ID | 末节点证据 |
| --- | --- | --- |
| J01 | `8141781a-8c04-42a6-a4ae-83c793cf7aab` | [截图](http://127.0.0.1:4320/api/v1/artifacts/9751cc31-51e7-4836-9184-5d8d67773ea6/content) |
| J02 | `ea5ce3a8-1bd8-46b1-b7b9-e77117c0d644` | [截图](http://127.0.0.1:4320/api/v1/artifacts/378d8cd6-7e48-45e4-bb7e-7c2dc5e707b0/content) |
| J03 | `a37a2dd4-d9d1-4e65-9527-211e19903b01` | [截图](http://127.0.0.1:4320/api/v1/artifacts/4a5be4d8-afc4-4bd7-aca0-1585a387ff1b/content) |
| J04 | `18c50903-aeaf-4616-97ca-0504e9807263` | [截图](http://127.0.0.1:4320/api/v1/artifacts/f346b406-5956-4229-b5af-3cc03af19000/content) |
| J05 | `e31dcbbb-98f4-4ff1-ba24-fc3f0e725af8` | [截图](http://127.0.0.1:4320/api/v1/artifacts/d1fe53e1-444e-4c6a-b6da-5c87c45767d4/content) |
| J06 | `e2e0a715-cfaa-410b-ae2f-09d6978ca328` | [截图](http://127.0.0.1:4320/api/v1/artifacts/5f6a340f-963c-4fa7-a440-09d95f6d893f/content) |
