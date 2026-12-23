<a href="https://workaio.hungga1711.dev/live-demo"><img src="docs/assets/hero.png" alt="Workaio. Work, redesigned with AI. Workaio: processes redesigned with AI, a process measured before and after, and an agent's run on a task"></a>

<p align="center">
  <a href="https://workaio.hungga1711.dev/live-demo"><img alt="Try the live demo" src="https://img.shields.io/badge/Try%20the%20live%20demo-4F46E5?style=for-the-badge" height="40"></a>
  &nbsp;&nbsp;
  <a href="#install"><img alt="Install in one line" src="https://img.shields.io/badge/Install%20in%20one%20line-475569?style=for-the-badge" height="40"></a>
</p>

<p align="center"><sub>The demo opens in your browser with a sample company. No sign-up.</sub></p>

<p align="center">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/hungga1711/workaio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/hungga1711/workaio?style=flat"></a>
  <a href="https://github.com/hungga1711/workaio/pkgs/container/workaio"><img alt="Docker image" src="https://img.shields.io/badge/ghcr.io-workaio-blue?logo=docker"></a>
  <br>
  <a href="README.vi.md">Tiếng Việt</a> · <a href="README.zh.md">中文</a> · <a href="README.es.md">Español</a>
</p>

Your team already pays for ChatGPT or Claude. Mostly it sits in a browser tab, next to the work. **Workaio puts it inside the work:** you decide which steps AI does, hand whole tasks to agents, and read the result off your own tasks instead of guessing.

## What it does

### 1 · Redesign a process, then measure it

Take work that repeats: answering a ticket, fixing a bug, writing a launch post. Lay out who does each step now (AI, a person, an agent, an approval) and switch to the new way. Workaio compares time to done, on-time rate, AI share and rework before and after, from real tasks, and tells you when there are too few to say.

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/processes"><img src="docs/assets/readme/process.png" alt="Redesign a process, then measure it"></a>

### 2 · Hand a task to an agent and watch every step

Assign a task to a workflow (22 templates ship with it, or build your own). The agent works step by step, asks a person when it is unsure, stops for approval where you said so, and puts the result on the task. The map shows what went in, what came out and how long each step waited for a human.

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/workflows"><img src="docs/assets/readme/agents.png" alt="Hand a task to an agent and watch every step"></a>

### 3 · Ask about your own company

Ask in plain words. It reads your tasks, documents, meetings and chat with **the asker's own access**, shows its sources, and asks before it changes anything.

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/ask"><img src="docs/assets/readme/ask.png" alt="Ask about your own company"></a>

### 4 · And the workspace around it

One place for the work itself, so the AI has something real to work on.

<a href="https://workaio.hungga1711.dev/live-demo/app/work/tasks"><img src="docs/assets/readme/board.png" alt="And the workspace around it"></a>

<table>
<tr><td><b>Tasks & projects</b></td><td>Board, list, Gantt, goals, custom fields</td></tr>
<tr><td><b>Chat & calls</b></td><td>Channels, threads, direct messages, voice and video</td></tr>
<tr><td><b>Meetings</b></td><td>Agenda, minutes, action items that become tasks</td></tr>
<tr><td><b>Docs & whiteboards</b></td><td>Pages with live co-editing, Excalidraw boards</td></tr>
<tr><td><b>Requests & approvals</b></td><td>Leave, purchases, decisions with a trail</td></tr>
<tr><td><b>Time</b></td><td>Attendance, leave, holidays</td></tr>
</table>

<sub>Pictures are from the live demo's sample company.</sub>

## Your AI, your server

- **Bring any AI.** An API key (OpenAI, Anthropic, Gemini…), an OpenAI-compatible server, or Claude Code, Codex and Ollama on a team member's own computer, connected with one pasted line.
- **Nothing leaves your server.** No telemetry, no account with us. One installation is one company.
- **A safety net for sensitive data.** ID numbers, cards, secrets and your own keywords are warned about, masked or blocked before they reach an AI.
- **Nobody reads anyone's prompts.** Managers see how AI is used and whether it helps, never the text.
- **MIT licensed.** Use it, change it, host it for others. English, Tiếng Việt, 中文, Español.

<a name="install"></a>

## Install

```bash
curl -fsSL https://raw.githubusercontent.com/hungga1711/workaio/main/infra/production/install.sh | sh
```

You need a server with Docker, 2 CPU cores, 2 GB of RAM and 20 GB of disk.

1. Run the line above. It asks for your domain and starts everything: one image, one Postgres, HTTPS included.
2. Open the address it prints and create your company.
3. Connect an AI in **AI › Connect** and invite your team.

Want to look around first? [Fill it with a sample company](infra/production/README.md) in one command. Backups, upgrades and every setting are in the [self-host guide](infra/production/README.md).

## Questions

<details>
<summary><b>Do I need to pay for anything?</b></summary>

No. Workaio is MIT licensed and has no paid plan. You pay for your server and for whatever AI you connect; a local model costs nothing.

</details>

<details>
<summary><b>Does it work without AI?</b></summary>

Tasks, chat, docs, meetings and time work on their own. Processes, agents and Ask need an AI connected, and say so until one is.

</details>

<details>
<summary><b>Where does my data go?</b></summary>

Nowhere. It stays in the Postgres database on your server. What you send to an AI goes to the AI you chose, and to nobody else.

</details>

<details>
<summary><b>Can my team's AI use be watched?</b></summary>

Only if an admin turns AI Insights on and each person connects the browser extension themselves. People see everything recorded about them, and nobody but the person reads their prompts.

</details>

## Contributing

```bash
git clone https://github.com/hungga1711/workaio && cd workaio
pnpm install && pnpm build:packages && cp .env.example .env
pnpm infra:up && pnpm migrate
pnpm dev:server                          # backend :4000
pnpm --filter @workaio/web dev           # http://localhost:3000/setup
```

Start with [CONTRIBUTING.md](CONTRIBUTING.md), then [docs/](docs/README.md) for how it is built. Security problems: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
