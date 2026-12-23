<p align="center"><img src="docs/assets/logo.svg" width="72" height="72" alt="Workaio logo"></p>

<h1 align="center">Workaio</h1>

<p align="center"><strong>Work, redesigned with AI.</strong><br>Tasks, chat and your company's AI in one app, on your own server.</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/hungga1711/workaio/pkgs/container/workaio"><img alt="Container image" src="https://img.shields.io/badge/ghcr.io-hungga1711%2Fworkaio-blue?logo=docker"></a>
  <a href="https://github.com/hungga1711/workaio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/hungga1711/workaio?style=flat"></a>
</p>

<p align="center">
  <a href="https://workaio.hungga1711.dev/live-demo"><strong>Try the live demo</strong></a> ·
  <a href="#install-in-one-line">Install</a> ·
  <a href="https://workaio.hungga1711.dev/docs">Docs</a> ·
  <a href="#contributing">Contributing</a>
  <br>
  <a href="README.vi.md">Tiếng Việt</a> · <a href="README.zh.md">中文</a> · <a href="README.es.md">Español</a>
</p>

![Workaio: AI › Processes, a process measured before and after, and an agent's run on a task](docs/assets/hero.png)

Your team already pays for ChatGPT or Claude. Workaio is where that turns into a different way of working: you decide
which steps of the work AI does, hand whole tasks to agents, and see from the work itself whether it got faster.

## Install in one line

You need a server with Docker, 2 CPU cores, 2 GB of RAM and 20 GB of disk.

```bash
curl -fsSL https://raw.githubusercontent.com/hungga1711/workaio/main/infra/production/install.sh | sh
```

Open the address it prints, create your company, invite your team and connect an AI in **AI › Connect**. One image,
one Postgres, no external services. Want to look around first? [Fill it with a sample company](infra/production/README.md). Backups, upgrades, HTTPS and every setting:
[self-host guide](infra/production/README.md).

## What you get

### Redesign a process, then measure it

Pick recurring work ("answer a customer ticket", "fix a reported bug"), lay out who does each step (AI, a person, an
agent, an approval) and switch to the new way. Workaio compares time to done, on-time rate and AI share before and
after, from real tasks, and says when there are too few to tell.

![A process measured before and after](docs/assets/readme/processes.png)

### Hand tasks to agents, and watch them work

Assign a task to a workflow. The agent works step by step, asks a person when it is unsure, waits for approval where
you said so, and puts the result on the task. The agent map shows every step, what went in, what came out and how long
it waited.

![An agent's run on a task, step by step](docs/assets/readme/agent-map.png)

### Everything the team needs, in one place

Home shows who needs a hand, what waits for your decision and how the team used AI this week. Around it: tasks and
projects, chat and calls, meetings, requests and approvals, attendance and leave, docs and whiteboards. Ask AI about
any of it; it answers with the asker's own access.

![Home: today, AI this week, meetings, tasks and the team](docs/assets/readme/home.png)

### Your AI, your data

- **Any AI:** an API key (OpenAI, Anthropic, Gemini…), an OpenAI-compatible server, or Claude Code, Codex and Ollama on
  a team member's own computer, connected with one pasted line.
- **Your server:** nothing is sent to us or to any third party. One installation is one company.
- **A safety net:** sensitive data is redacted or blocked before it reaches an AI, and every AI call is recorded.
- **Open source:** MIT licensed. Use it, change it, host it for others.

## Contributing

```bash
git clone https://github.com/hungga1711/workaio && cd workaio
pnpm install && pnpm build:packages && cp .env.example .env
pnpm infra:up && pnpm migrate
pnpm dev:server                          # backend on :4000
pnpm --filter @workaio/web dev         # http://localhost:3000/setup
```

Start with [CONTRIBUTING.md](CONTRIBUTING.md), then [docs/](docs/README.md) for how it is built.
Security problems: [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
