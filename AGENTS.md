# AGENTS.md

本项目第一语言为中文。面向用户的文档、提示、review 与总结默认使用中文；代码标识符、配置 key、日志字段和 commit message 使用英文。

## 项目边界

- 只收纳可跨项目迁移、能够规范开发流程或提高重复工作效率的 Codex hooks / skills。
- 不接收一次性脚本、业务项目专用逻辑、不可迁移配置或空占位模块。
- 每个模块必须可独立安装；模块之间不建立隐式依赖。
- 当前只支持官方 Codex、macOS/Linux 与 Bark 官方服务。
- 当前不发布 npm；安装器必须继续支持通过 GitHub tag 使用 npx 运行。

## 实现约束

- 保持最小实现，不预建插件 SDK、模块依赖图、外部模块源或跨 Agent 适配层。
- Node 安装器保持零运行时依赖，优先使用 Node 标准库。
- hook 运行时使用 uv 与 Python 标准库，不读取目标项目环境。
- 项目级安装默认不进入 Git；只修改 `.git/info/exclude`，不修改 `.gitignore`。
- 凭证、状态和日志只能位于用户级私有目录，文件权限为 `0600`。
- 安装、升级与卸载不得覆盖用户改动，不提供隐式 `--force`。
- hook 必须 fail-open：通知失败不得影响 Codex，且不得向 stdout 输出内容。
- 默认通知只包含项目目录名与状态，不发送目标内容、回复、错误或绝对路径。
- 行为、CLI 或落盘格式变化时，先更新 README，再修改代码。

## 测试

- Node 使用内置 `node:test`。
- Python 使用标准库 `unittest`。
- 所有外部通知请求必须 mock。
- 改动安装流程时至少覆盖安装、冲突保护、doctor 和卸载路径。

提交只包含当前任务相关文件，commit message 使用 Conventional Commits。
