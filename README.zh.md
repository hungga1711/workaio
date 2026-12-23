<a href="https://workaio.hungga1711.dev/live-demo"><img src="docs/assets/hero.png" alt="Workaio. 用 AI 重新设计工作。 Workaio：用 AI 重新设计的流程、流程的前后对比，以及智能体在任务上的运行"></a>

<p align="center">
  <a href="https://workaio.hungga1711.dev/live-demo"><img alt="试用在线演示" src="https://img.shields.io/badge/%E8%AF%95%E7%94%A8%E5%9C%A8%E7%BA%BF%E6%BC%94%E7%A4%BA-4F46E5?style=for-the-badge" height="40"></a>
  &nbsp;&nbsp;
  <a href="#install"><img alt="一行命令安装" src="https://img.shields.io/badge/%E4%B8%80%E8%A1%8C%E5%91%BD%E4%BB%A4%E5%AE%89%E8%A3%85-475569?style=for-the-badge" height="40"></a>
</p>

<p align="center"><sub>演示在浏览器中直接打开，内含一家示例公司，无需注册。</sub></p>

<p align="center">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/hungga1711/workaio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/hungga1711/workaio?style=flat"></a>
  <a href="https://github.com/hungga1711/workaio/pkgs/container/workaio"><img alt="Docker image" src="https://img.shields.io/badge/ghcr.io-workaio-blue?logo=docker"></a>
  <br>
  <a href="README.md">English</a> · <a href="README.vi.md">Tiếng Việt</a> · <a href="README.es.md">Español</a>
</p>

你的团队已经在为 ChatGPT 或 Claude 付费，但它多半只待在浏览器的一个标签页里，在工作旁边。**Workaio 把它放进工作里：**由你决定哪些步骤交给 AI，把整项任务交给智能体，并从自己的任务中读出结果，而不是靠猜。

## 它能做什么

### 1 · 重新设计流程，然后衡量它

选一项重复的工作：回复工单、修复缺陷、撰写发布文章。安排每一步由谁来做（AI、人、智能体、审批），然后切换到新方式。Workaio 用真实任务对比前后的完成时间、按时率、AI 占比和返工率，任务太少时会直说无法判断。

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/processes"><img src="docs/assets/readme/process.png" alt="重新设计流程，然后衡量它"></a>

### 2 · 把任务交给智能体，逐步查看

把任务指派给一个工作流（自带 22 个模板，也可以自己搭建）。智能体逐步执行，不确定时询问同事，在你设定的地方停下等待审批，并把结果放回任务上。地图展示每一步的输入、输出，以及等人等了多久。

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/workflows"><img src="docs/assets/readme/agents.png" alt="把任务交给智能体，逐步查看"></a>

### 3 · 就你自己的公司提问

用平常的话提问。它**按提问者自己的权限**读取任务、文档、会议和聊天，给出来源，并在做任何更改之前先征得同意。

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/ask"><img src="docs/assets/readme/ask.png" alt="就你自己的公司提问"></a>

### 4 · 以及围绕它的工作空间

工作本身都在一处，AI 才有真实的东西可做。

<a href="https://workaio.hungga1711.dev/live-demo/app/work/tasks"><img src="docs/assets/readme/board.png" alt="以及围绕它的工作空间"></a>

<table>
<tr><td><b>任务与项目</b></td><td>看板、列表、甘特图、目标、自定义字段</td></tr>
<tr><td><b>聊天与通话</b></td><td>频道、话题、私信、语音和视频</td></tr>
<tr><td><b>会议</b></td><td>议程、纪要、可转为任务的行动项</td></tr>
<tr><td><b>文档与白板</b></td><td>实时协作的页面、Excalidraw 白板</td></tr>
<tr><td><b>申请与审批</b></td><td>请假、采购、有记录的决策</td></tr>
<tr><td><b>考勤</b></td><td>打卡、请假、节假日</td></tr>
</table>

<sub>图片来自在线演示中的示例公司。</sub>

## 你的 AI，你的服务器

- **任意 AI。** API 密钥（OpenAI、Anthropic、Gemini…）、兼容 OpenAI 的服务器，或员工电脑上的 Claude Code、Codex 和 Ollama，粘贴一行即可接入。
- **数据不离开你的服务器。** 没有遥测，也不需要在我们这里注册账号。一次安装就是一家公司。
- **敏感数据安全网。** 证件号、卡号、密钥和公司自定义关键词在到达 AI 之前会被提醒、遮盖或拦截。
- **没有人能读别人的提示词。** 管理者看到的是 AI 如何被使用、是否有帮助，而不是内容。
- **MIT 许可。** 可以使用、修改，也可以为他人托管。English、Tiếng Việt、中文、Español。

<a name="install"></a>

## 安装

```bash
curl -fsSL https://raw.githubusercontent.com/hungga1711/workaio/main/infra/production/install.sh | sh
```

需要一台装有 Docker 的服务器，2 核 CPU、2 GB 内存、20 GB 磁盘。

1. 运行上面那一行命令。它会询问域名并启动一切：一个镜像、一个 Postgres，自带 HTTPS。
2. 打开它输出的地址，创建公司。
3. 在 **AI › 连接** 中接入 AI，并邀请团队。

想先看看？用一条命令[填入一家示例公司](infra/production/README.md)。备份、升级和所有设置见[自托管指南](infra/production/README.md)。

## 常见问题

<details>
<summary><b>需要付费吗？</b></summary>

不需要。Workaio 采用 MIT 许可，没有付费版本。你只需支付服务器和所接入 AI 的费用；本地模型不花钱。

</details>

<details>
<summary><b>没有 AI 能用吗？</b></summary>

任务、聊天、文档、会议和考勤可以独立使用。流程、智能体和提问需要接入 AI，未接入时会明确提示。

</details>

<details>
<summary><b>我的数据去了哪里？</b></summary>

哪里也不去。它保存在你服务器上的 Postgres 数据库中。你发给 AI 的内容只会到达你选择的那个 AI。

</details>

<details>
<summary><b>公司能监视员工使用 AI 吗？</b></summary>

只有管理员开启 AI Insights、且每个人自己连接浏览器扩展后才会记录。每个人都能看到关于自己的全部记录，除本人外没有人能读到提示词。

</details>

## 参与贡献

```bash
git clone https://github.com/hungga1711/workaio && cd workaio
pnpm install && pnpm build:packages && cp .env.example .env
pnpm infra:up && pnpm migrate
pnpm dev:server                          # backend :4000
pnpm --filter @workaio/web dev           # http://localhost:3000/setup
```

先读 [CONTRIBUTING.md](CONTRIBUTING.md)，再看 [docs/](docs/README.md) 了解它是如何构建的。安全问题：[SECURITY.md](SECURITY.md)。

## 许可证

[MIT](LICENSE)
