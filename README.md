# TheConformists

跨平台（Windows / macOS / Linux）本地多 AI CLI 可视化统筹与协作界面。

## 功能特性

- **项目列表与独立工作区**：支持创建、切换、删除多个项目，独立保存各项目的模型编排、进度、对话与通信记录。
- **本地工作区 & 云端模式**：
  - **本地模式**：新建项目时支持系统原生文件夹选择弹窗（Windows / macOS / Linux）与内置目录浏览器，同时识别 Gemini 网页版已挂载目录。
  - **云端模式**：自动切换至 `agy --remote-agent`（可选 `--project`）、`codex exec --cloud`（可选 `--env`）及 Gemini 网页版任务模式。
- **本地模型动态拉取**：自动跨平台探测并拉取用户当前可用模型：
  - **Gemini**：`agy` CLI（本地 / Cloud）、独立 `gemini` CLI、Gemini 网页版任务模式
  - **GPT**：OpenAI `codex` CLI（PATH / macOS App / WindowsApps 自动探测，动态读取 `~/.codex/models_cache.json`）
  - **Claude**：`agy` 内置 Claude 模型 + 独立 `claude` CLI
  - **DeepSeek**：DeepSeek Harness (`dsh`) + 自定义路径
- **统筹与执行协同**：指定 1 个统筹模型与 1~N 个执行模型；与统筹者对话制定方案后一键派发执行。
- **实时额度监控**：顶部常驻实时额度条 + 详情抽屉，拉取 `agy usage`、Codex `rate_limits` 及会话 Token 消耗。
- **自然语言进度与 AI 通信总线**：可视化协作拓扑 + 各 AI 自然语言进度卡片 + AI 间直接互传通信总线。
- **日间 / 夜间模式**：右上角一键切换，零冗余装饰结构。

## 开发与运行

需要 Node.js >= 18。

```bash
npm install
npm run dev
```

生产模式启动（自动打开浏览器）：

```bash
npm run build
npm start
```

## 打包跨平台便携分发包（Windows / macOS / Linux）

```bash
npm run package
```

将在 `release/` 生成可直接分享给他人的便携目录、`.zip`（Windows / macOS）及 `.tar.gz`（macOS / Linux），内含预编译产物、纯 JS 运行时依赖及各平台双击启动脚本（`start-windows.bat`、`start-macos.command`、`start-linux.sh`）。
