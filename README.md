# TheConformists

跨平台（Windows / macOS / Linux）本地多 AI CLI 可视化统筹与协作界面。

左侧图标栏切换三种模式：

- **团队**：和统筹者讨论方案，由它拆成任务派给执行者，再汇总结果。
- **对话**：和任意一个模型单独聊。每个标签页一个对话，可同时进行；聊到一半也能换模型，此前的内容会一起带过去。
- **聊天室**：2 到 8 个 AI 轮流发言、互相回应。你随时可以插话，用 `@名字` 点名；可为每位成员设定角色，并限制连续发言条数。聊天室里的 AI 被要求只聊天，Codex 与 API 模型另有只读限制。

## 功能特性

- **拖放文件**：把文件或文件夹拖进任意对话，也可以粘贴图片或点回形针选择（一次最多 20 个，每个不超过 50 MB）。小文本直接写进提示词，其余以路径交给 AI；图片会传给 Codex 和支持图片的 API 模型。
- **额度断点**：任何 AI（包括统筹者）额度用尽时，记下断在哪里，到恢复时间后自动从断点继续；也可以立即继续、换一个模型接着做，或放弃。断点在重启后仍然有效。厂商没说恢复时间时，会间隔重试；余额不足则等你处理。
- **后台运行**：桌面版关闭窗口后留在托盘继续工作，完成或额度用尽时通知你；浏览器版关掉网页也不影响运行。
- **查看改动**：在「改动」里查看工作目录未提交的文件差异（需要 Git 仓库）。
- **项目列表与独立工作区**：支持创建、切换、删除多个项目，独立保存各项目的模型编排、进度、对话与通信记录。
- **本地工作区 & 云端模式**：
  - **本地模式**：新建项目时支持系统原生文件夹选择弹窗（Windows / macOS / Linux）与内置目录浏览器，同时识别 Gemini 网页版已挂载目录。
  - **云端模式**：自动切换至 `agy --remote-agent`（可选 `--project`）、`codex exec --cloud`（可选 `--env`）及 Gemini 网页版任务模式。
- **本地模型动态拉取**：自动跨平台探测并拉取用户当前可用模型：
  - **Gemini**：`agy` CLI（本地 / Cloud）、独立 `gemini` CLI、Gemini 网页版任务模式
  - **GPT**：OpenAI `codex` CLI（PATH / macOS App / WindowsApps 自动探测，动态读取 `~/.codex/models_cache.json`）
  - **Claude**：`agy` 内置 Claude 模型 + 独立 `claude` CLI
  - **DeepSeek**：DeepSeek Harness (`dsh`) + 自定义路径
  - **其他 CLI**：Qwen Code、OpenCode、GitHub Copilot CLI、Grok CLI、CodeBuddy、Kilo Code
  - **API 服务**：任何兼容 OpenAI 接口的服务（OpenRouter、DeepSeek、Kimi、百炼、智谱、硅基流动、本机 Ollama 等），在设置里填写地址与 Key。模型可读写工作目录内的文件；「自动执行」下还能运行命令
  - **自定义命令**：任何从标准输入读提示词、把回答打印出来的程序
- **统筹与执行协同**：指定 1 个统筹模型与 1~N 个执行模型；与统筹者讨论方案后一键派发执行。开启「自动推进」时，执行结果会自动回报给统筹者，由它决定下一步，直到完成或达到轮次上限。
- **可控的运行**：可中止单个 AI 或整个项目，失败或中止的任务可单独重试；同一 AI 的多个任务依次执行。
- **实时额度监控**：顶部显示各家最紧张的额度窗口，详情面板列出全部窗口与会话 Token 消耗（来自 `agy usage`、Codex `rate_limits`）。
- **团队与通信**：团队面板显示分工、进度与消息流向；通信面板记录派发、互传与回报，也可绕过统筹者直接给某个 AI 发消息。
- **浅色 / 深色模式**：默认跟随系统，可手动切换；窄屏与手机宽度下可用。

快捷键：`Enter` 发送，`Shift + Enter` 换行，`Ctrl / ⌘ + Enter` 直接派发。

## 数据与安全

- 设置与项目保存在 `~/.theconformists`（可用环境变量 `CONFORMISTS_HOME` 更改），仅当前用户可读。各 API Key 以明文存放在其中的 `config.json`；拖入的附件存放在 `uploads/`。
- 服务只监听 `127.0.0.1`，并拒绝来自其他网站的请求。若通过自己的反向代理访问，用 `CONFORMISTS_ALLOWED_HOSTS=域名1,域名2` 放行。
- 「自动执行」会跳过各 CLI 的权限确认，AI 可直接修改文件和运行命令，建议只用于有版本管理的目录。
- 端口默认 4310，可用环境变量 `PORT` 更改。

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

运行测试（使用模拟 CLI，不会调用真实模型）：

```bash
npm test
```

## 桌面版

独立窗口的桌面程序（Electron），不经过浏览器，目标电脑也无需安装 Node.js（各 AI CLI 仍需自行安装）。

```bash
npm run desktop
```

编译 Windows 安装程序和免安装单文件，结果在 `release/`（需要 Node 22.12 及以上；在 Linux 上编译还需要 Wine）：

```bash
npm run build:desktop -- --win --x64
```

- 设置与项目和浏览器版共用 `~/.theconformists`，因此两者不能同时运行。
- 首次运行且没有任何项目时，会在「文档」里新建 `TheConformists` 文件夹作为默认工作目录。
- 关闭窗口后留在托盘继续运行，从托盘菜单退出；有 AI 正在工作时退出会先询问。可在设置里改为关闭窗口即退出。
- `Ctrl` + `+` / `-` / `0` 缩放界面，`F12` 打开开发者工具。

## 打包浏览器版便携分发包（Windows / macOS / Linux）

```bash
npm run package
```

将在 `release/` 生成可直接分享给他人的便携目录、`.zip`（Windows / macOS）及 `.tar.gz`（macOS / Linux），内含预编译产物、纯 JS 运行时依赖及各平台双击启动脚本（`start-windows.bat`、`start-macos.command`、`start-linux.sh`）。
