<p align="center"><img src="docs/assets/logo.svg" width="72" height="72" alt="Workaio logo"></p>

<h1 align="center">Workaio</h1>

<p align="center"><strong>用 AI 重新设计工作。</strong><br>任务、聊天和公司的 AI，在一个应用里，运行在你自己的服务器上。</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/hungga1711/workaio/pkgs/container/workaio"><img alt="Container image" src="https://img.shields.io/badge/ghcr.io-hungga1711%2Fworkaio-blue?logo=docker"></a>
  <a href="https://github.com/hungga1711/workaio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/hungga1711/workaio?style=flat"></a>
</p>

<p align="center">
  <a href="https://workaio.hungga1711.dev/live-demo"><strong>试用在线演示</strong></a> ·
  <a href="#一行安装">安装</a> ·
  <a href="https://workaio.hungga1711.dev/docs">文档</a> ·
  <a href="#参与贡献">参与贡献</a>
  <br>
  <a href="README.md">English</a> · <a href="README.vi.md">Tiếng Việt</a> · <a href="README.es.md">Español</a>
</p>

![Workaio：AI › 流程，一个流程的前后对比，以及智能体在任务上的运行](docs/assets/hero.png)

你的团队已经在为 ChatGPT 或 Claude 付费。Workaio 让它变成新的工作方式：由你决定哪些步骤交给 AI，把整项任务交给智能体，
并从工作本身看出是否更快了。

## 一行安装

需要一台装有 Docker 的服务器，2 核 CPU、2 GB 内存、20 GB 磁盘。

```bash
curl -fsSL https://raw.githubusercontent.com/hungga1711/workaio/main/infra/production/install.sh | sh
```

打开它输出的地址，创建公司，邀请团队，在 **AI › 连接** 中接入 AI。一个镜像、一个 Postgres，无需外部服务。
备份、升级、HTTPS 和所有设置：[自托管指南](infra/production/README.md)。

## 你能得到什么

### 重新设计流程，然后衡量它

选择重复的工作（"回复客户工单"、"修复报告的缺陷"），安排每一步由谁来做（AI、人、智能体、审批），然后切换到新方式。
Workaio 用真实任务对比前后的完成时间、按时率和 AI 占比，任务太少时会直说无法判断。

![一个流程的前后对比](docs/assets/readme/processes.png)

### 把任务交给智能体，看它工作

把任务指派给一个工作流。智能体逐步执行，不确定时询问同事，在你设定的地方等待审批，并把结果放回任务上。
智能体地图展示每一步的输入、输出和等待时长。

![智能体在任务上的逐步运行](docs/assets/readme/agent-map.png)

### 团队所需，一处齐全

首页显示谁需要帮助、什么在等你决定，以及团队本周如何使用 AI。周围是：任务和项目、聊天和通话、会议、申请和审批、
考勤和请假、文档和白板。可以就其中任何内容提问 AI，它只按提问者自己的权限作答。

![首页：今天、本周 AI、会议、任务和团队](docs/assets/readme/home.png)

### 你的 AI，你的数据

- **任意 AI：** API 密钥（OpenAI、Anthropic、Gemini…）、兼容 OpenAI 的服务器，或员工电脑上的 Claude Code、Codex 和
  Ollama，粘贴一行即可接入。
- **你的服务器：** 不向我们或任何第三方发送数据。一次安装就是一家公司。
- **安全网：** 敏感数据在到达 AI 之前被遮盖或拦截，每次 AI 调用都有记录。
- **开源：** MIT 许可。可以使用、修改，也可以为他人托管。

## 参与贡献

```bash
git clone https://github.com/hungga1711/workaio && cd workaio
pnpm install && pnpm build:packages && cp .env.example .env
pnpm infra:up && pnpm migrate
pnpm dev:server                          # backend :4000
pnpm --filter @workaio/web dev         # http://localhost:3000/setup
```

先读 [CONTRIBUTING.md](CONTRIBUTING.md)，再看 [docs/](docs/README.md) 了解它是如何构建的。
安全问题：[SECURITY.md](SECURITY.md)。

## 许可证

[MIT](LICENSE)
