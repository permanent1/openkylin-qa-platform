# 用户旅程 DSL v1

DSL 描述社区基础设施的只读路径。YAML 和 JSON 共享同一 Schema。语法版本 `schemaVersion` 由编译器识别，旅程发布版本由平台管理，二者各自演进。当前 Schema 通过 `GET /api/v1/dsl/schemas/1.0.0` 查询。预览中的 `version`、`site: A -> B` 和名称标签通过迁移处理。

可运行的动作包括 `goto`、`clickNavigation`、`assertVisible`、`assertText`、`assertTitle`、`assertUrl`。站点可用 UUID 或 slug 声明，例如 `fixture-home`、`fixture-docs`。运行时使用获准的精确只读路径，变量只用于内容或标题断言。W13–W16 新增独立的 `community-public` 环境，只接受固定公开 HTTPS 路径，并且默认关闭。当前可运行双站点模板可在本地数据模式新建旅程时获取。[公开旅程验收](COMMUNITY_PLATFORMS.md#journey-coverage-公开只读验收)

## 最小实例

以下为受控本地环境的可验收样例。站点、域名和公开路径由环境修订解释。

```yaml
schemaVersion: "1.0.0"
meta:
  id: home-to-docs
  name: 官网到文档
  persona: 社区小白
  readOnly: true
allowedSites: [site-home, site-docs]
runtime:
  stepTimeoutMs: 15000
  maxRetries: 1
  matrix:
    browsers: [chromium]
    viewports:
      - id: desktop
        width: 1440
        height: 900
steps:
  - id: open-home
    name: 打开社区首页
    action: goto
    siteId: site-home
    path: /
  - id: find-docs
    name: 检查文档入口
    action: assertVisible
    siteId: site-home
    locator: { role: link, name: 文档, exact: true }
  - id: open-docs
    name: 跳转文档站
    action: clickNavigation
    siteId: site-home
    destinationSiteId: site-docs
    locator: { role: link, name: 文档, exact: true }
    expectedPathPrefix: /zh/
  - id: check-docs
    name: 检查文档导航及关键链接
    action: assertVisible
    siteId: site-docs
    locator: { role: navigation }
    checks: [links, dom, a11y]
artifacts:
  screenshot: onFailure
  dom: onFailure
  network: metadata
  trace: onFailure
```

## 字段与操作

| 字段 | 约束 |
| --- | --- |
| `schemaVersion`、`meta` | 语法版本为 `1.0.0`，`meta.id` 对应旅程 slug，名称必填，`readOnly` 必须为 `true` |
| `allowedSites` | 已注册站点 ID，去重。运行时还需符合环境、站点及平台限制 |
| `runtime` | 可选的 `stepTimeoutMs, runTimeoutMs, maxRetries, maxConcurrent, rateLimitPerSec, matrix`。矩阵字段同 API，其中 `runnerArch` 可缺省，由运行上下文决定 |
| `steps[]` | 当前版本中唯一且稳定的 `id`，含名称、动作、站点。支持步骤级 `timeoutMs, maxRetries, checks` |
| `artifacts` | 截图、DOM 和 Trace 可选 `never | onFailure | always`，网络可选 `none | metadata`。生产环境和留存策略可收紧采集 |
| `locator` | 支持 `role + name?`、`testId`、`text + exact?`、`label + exact?` 或 `css` 中一种，优先采用语义定位 |
| `checks` | 枚举 `links | dom | a11y | visual`。可选检查按运行配置和步骤定义取交集，步骤动作本身的断言始终执行 |

| 动作 | 补充参数 | 行为 |
| --- | --- | --- |
| `goto` | `siteId, path, query?` | 从环境修订取 origin，访问允许的公开路径；查询参数按该站点策略白名单解析 |
| `clickNavigation` | `siteId, destinationSiteId, locator, expectedPathPrefix` | 只跟随确认可读的链接或已登记导航控件。验证当前页、目的地与最终 URL，禁止提交表单 |
| `assertVisible` | `siteId, locator` | 校验唯一、可见的目标 |
| `assertText` | `siteId, locator, expectedText, match` | `match=equals|contains`，比较受控文本 |
| `assertTitle` | `siteId, expectedText, match` | `match=equals|contains`，比较当前页面标题。失败记录 `TITLE_ASSERTION` |
| `assertUrl` | `siteId, expectedPathPrefix` | 判断当前源和路径，路径前缀按段匹配 |
| `checkLinks` | `siteId, locator?` | 检查当前页允许范围内的链接。镜像仅查入口与必要元数据 |
| `captureVisual` | `siteId, baselineKey, locator?` | 在固定浏览器、视口和渲染环境下截图并匹配基线 |

普通页面交互由安全动作表示，例如通过公开查询路径找文档，通过可读链接切换镜像架构。需要新动作时走 [扩展开发流程](ARCHITECTURE.md#extension-guide)。生产 DSL 禁止执行任意 JavaScript、生产登录、签署 CLA、提交反馈、修改账号及传入 Cookie 或令牌。隔离测试身份由环境策略提供，DSL 只引用非敏感配置。

## 校验与编译

1. 限制源码字节数、嵌套深度、节点数及别名。YAML 语法错误、重复键、不支持的标签、重复节点 ID 和未知字段产生可定位诊断。
2. 校验 `meta.id`、动作形状、定位器以及数值范围。对未注册动作、非 HTTPS 生产目标、未登记源、环境缺失变量和不受支持矩阵返回明确错误。
3. 只展开受支持的变量引用。记法为 `${NAME}`，仅允许在声明可插值的字符串字段中使用，例如只读查询值和断言文本。源、路径约束和权限解析由平台判定，变量不得改变已批准 origin。
4. 解析执行值的顺序为**步骤显式参数 → 运行覆盖 → DSL 运行参数 → 环境默认值 → 全局默认值**。步骤参数只作用于对应步骤，平台硬上限与站点配额始终生效。超出允许范围返回诊断。视觉阈值和留存策略由运行固定配置决定，代码中使用基点与毫秒。
5. 编译为确定性的计划，生成规范化配置哈希。计划保存动作、允许站点、矩阵、已解析配置、源码位置映射与编译器版本。工作人员可先查看诊断和预览，再发布或试运行。

编辑器保存草稿、发布、试运行是三个操作。无效草稿可继续编辑，发布和试运行必须通过相同校验。发布保留原文、Schema 版本、作者和哈希。草稿试运行固定执行时的原文与编译结果，不改变发布版本。历史运行头部展示其实际版本或草稿哈希。

## 从前端示例迁移

| 当前预览 | 正式实现 |
| --- | --- |
| `version` 和工作台版本下拉 | 独立的发布版本字段与 `schemaVersion`，按稳定 ID 查询 |
| `site: A -> B` | `siteId`、`destinationSiteId` 与环境映射 |
| `target: https://…` | 把已批准 origin 转成站点 ID，路径和查询参数保留为结构化字段 |
| `gotoWithSession` | 生产用公开认证入口检查；隔离环境通过明确的测试身份策略运行 |
| `click`、`filter`、`fillAndSearch` 等 | 迁移为经审核的只读动作。公开导航或公开查询替代写操作和泛用选择器 |
| `defaultTimeout: …`、`defaultRetry`、`retry` | 分别迁移为 `runtime.stepTimeoutMs`、`runtime.maxRetries`、`steps[].maxRetries` |
| 本地预览称「通过」的 DSL | 用共享 Schema 再验证，并在受控站点核对动作和证据 |

迁移脚本逐条产出源版本、目标文件、警告和需人工确认的目标。每条通过静态校验并有可复现运行后，才加入社区验收清单。
