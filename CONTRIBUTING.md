# 贡献指南

正式仓库地址、维护者及许可证见 [仓库申请材料](docs/OPERATIONS.md#repository-application) 和 [许可证状态](LICENSE_STATUS.md)。在社区确认前，本目录的代码不代表已经提交或被社区接收。

取得仓库后，先阅读仓库现有CONTRIBUTING、LICENSE及分支要求。使用干净克隆与功能分支；将本项目改动作为可审查差异迁入，保留已有历史。不要用当前无Git目录构造虚假的历史Commit。

本地配置和运行见README与docs/DEPLOYMENT.md。Node版本使用package.json中的范围。所有实际凭据由环境变量或部署侧提供，`.env.example`只含开发样例。

提交前执行：

```bash
npm ci
npm run typecheck
npm run build
# 启动本地依赖与受控站点后：
npm run verify:stage -- --strict-coverage
npm run release:prepare
```

改动说明应包含：问题和新行为、关联需求／Issue、代码范围、迁移影响、验证命令和真实结果、仍未完成的限制。使用 `.github/PULL_REQUEST_TEMPLATE.md` 中的内容也可手动填写Gitee PR描述，不假设Gitee会自动识别GitHub模板。

Commit按独立功能或修复组织，不为增加数量拆无意义提交。PR关联实际Commit SHA；审核与合并遵守社区权限。CI通过不代表PR已合并，合并以远端状态为准。

在“资产环境与权限 → 开源贡献与交付”登记真实证据。计划、本地提交、已推送、已提PR和已合并分别跟踪；人工登记待核验，不作为远端确认数。修改记录或仓库后重新核验。公共API不可用时保留无法核验状态，不填写虚构SHA／PR。
