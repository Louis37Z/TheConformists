# TheConformists

本地多 AI CLI 可视化统筹与协作界面。

## 核心能力

- **本地模型动态拉取**：自动探测本机已安装的 AI CLI 并拉取用户当前可用模型：
  - **Gemini**：`agy` CLI（本地 / `--remote-agent`）、独立 `gemini` CLI、以及 **Gemini 网页版任务模式**工作区桥接（自动识别 `%LOCALAPPDATA%\Gemini\connected_folders.json`）
  - **GPT**：OpenAI `codex` CLI（支持 PATH 与 WindowsApps 自动探测，动态读取 `~/.codex/models_cache.json`）
  - **Claude**：支持 `agy` 内置 Claude 模型与独立 `claude` CLI
  - **DeepSeek**：支持 DeepSeek Harness (`dsh`) 与自定义路径
- **统筹 + 执行角色编排**：指定 1 个统筹模型与 1~N 个执行模型；与统筹者对话制定方案后，一键由统筹者自动拆解并派发任务。
- **实时额度监控**：顶部常驻额度条 + 详情抽屉，实时拉取 `agy usage`（5h/7d 剩余与重置倒计时）、Codex 会话 `rate_limits`，并按会话累计 Token 消耗。
- **自然语言进度与 AI 互传总线**：每个 AI 卡片以自然语言实时简述当前进度；内置协作拓扑图与跨 AI 通信总线，允许 AI 相互发送消息、同步进度与统筹纠偏。

## 快速启动

```bash
npm install
npm run dev
```

打开 `http://localhost:5173` 即可使用（Windows 也可直接双击 `start.bat`）。

## 生产构建

```bash
npm run build
npm start
```
