# openKylin 质量观测台协作指南

## 开始改动前

- 阅读 [README.md](README.md) 了解运行方式和目录。以 [项目题目](docs/PROJECT_REQUIREMENTS.md) 为验收依据，以 项目申请书（本地归档：`logs/马越越-267180092-项目申请书.pdf`） 为技术方案依据。
- 查看 [架构](docs/ARCHITECTURE.md) 和 [开发路线](docs/PLAN.md#development-roadmap)，按当前任务的范围增量实现。修改技术方案或验收口径时同步更新相关文档。
- 当前在确认 UI，运行入口为 `apps/web/src/main.tsx`，页面和示例数据在 `apps/web/src/preview/OpenKylinPreview.jsx`。界面改动落在运行版，`ui-reference/openkylin.tsx` 保留为原始参考。

## 实现约定

- Web 使用 React、TypeScript、Vite、Tailwind CSS。新业务组件用 TypeScript。原型作为 JSX 迁入，后续在接入真实功能时按模块整理。
- Web 通过 REST 访问 Fastify API。API 管理资产、权限、版本和调度，独立 Runner 消费 BullMQ 队列。跨模块的数据契约归 `packages/contracts`。
- 旅程采用版本化、声明式 YAML/JSON。发布的旅程版本与执行快照应可追溯。状态、执行证据和门禁判定应可关联到运行、步骤及尝试。
- 生产场景限社区公开只读路径，限制目标站点和动作，遵守并发与请求限流。认证写入测试使用隔离环境和社区提供的测试账号。凭据与敏感信息不得进入 DSL、代码或证据。

## 验证

- 在根目录运行 `npm run typecheck` 和 `npm run build`。页面改动应在 `npm run dev` 启动后检查相关交互。
- 后续按模块补齐单元、集成和端到端测试。最终验收要求新增模块自动化测试覆盖率至少 80%，执行与部署步骤在本地和 CI 可复现。
