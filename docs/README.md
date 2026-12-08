# 核心文档导航

`docs/` 精简为 11 份核心文档和本导航。专题指南已合并到相关章节；原文件、阶段验证和过程材料归档在根目录 `logs/`，由 Git 忽略。

| 文档 | 内容 |
| --- | --- |
| [项目要求](PROJECT_REQUIREMENTS.md) | 题目范围、最终目标与验收依据 |
| [开发计划](PLAN.md) | 阶段任务、交付要求、当前进展与后续路线 |
| [系统架构](ARCHITECTURE.md) | 技术方案、模块职责和扩展开发 |
| [数据模型](DATA_MODEL.md) | 实体关系、数据库迁移与追溯 |
| [API 与 CI](API.md) | HTTP 契约、令牌管理、触发指南和 PR／发布接入示例 |
| [旅程 DSL](DSL.md) | 字段、动作、版本和校验约定 |
| [执行与巡检](EXECUTION.md) | 调度、重试、证据、门禁、持续监测和全局页面巡检 |
| [社区平台与旅程](COMMUNITY_PLATFORMS.md) | 站点清单、角色旅程、访问范围和健康判定 |
| [部署](DEPLOYMENT.md) | 本地启动、依赖、环境配置与复现 |
| [测试与验收](TESTING.md) | 验证命令、覆盖率和验收流程 |
| [运维与交付](OPERATIONS.md) | 维护、故障处理、贡献追踪、仓库材料和交付准备 |

## 常用章节

- [进展与开发路线](PLAN.md#development-roadmap)
- [扩展开发](ARCHITECTURE.md#extension-guide)
- [API／CI 操作指南](API.md#api-ci-guide) · [PR 与发布示例](API.md#ci-examples)
- [持续巡检与恢复](EXECUTION.md#continuous-monitoring) · [全局页面巡检](EXECUTION.md#page-inspection)
- [旅程覆盖](COMMUNITY_PLATFORMS.md#journey-coverage)
- [贡献台账](OPERATIONS.md#contributions) · [交付流程](OPERATIONS.md#delivery) · [仓库材料](OPERATIONS.md#repository-application)

文档保留带日期的历史实现与验收记录。仓库接收、部署和覆盖率等当前状态应以最新实测及社区确认为准。文中的 `logs/` 路径仅用于本地追溯，克隆仓库后不要求存在。
