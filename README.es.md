<p align="center"><img src="docs/assets/logo.svg" width="72" height="72" alt="Workaio logo"></p>

<h1 align="center">Workaio</h1>

<p align="center"><strong>El trabajo, rediseñado con IA.</strong><br>Tareas, chat y la IA de tu empresa en una sola app, en tu propio servidor.</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/hungga1711/workaio/pkgs/container/workaio"><img alt="Container image" src="https://img.shields.io/badge/ghcr.io-hungga1711%2Fworkaio-blue?logo=docker"></a>
  <a href="https://github.com/hungga1711/workaio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/hungga1711/workaio?style=flat"></a>
</p>

<p align="center">
  <a href="https://workaio.hungga1711.dev/live-demo"><strong>Prueba la demo</strong></a> ·
  <a href="#instala-con-una-línea">Instalación</a> ·
  <a href="https://workaio.hungga1711.dev/docs">Documentación</a> ·
  <a href="#contribuir">Contribuir</a>
  <br>
  <a href="README.md">English</a> · <a href="README.vi.md">Tiếng Việt</a> · <a href="README.zh.md">中文</a>
</p>

![Workaio: IA › Procesos, un proceso medido antes y después, y la ejecución de un agente en una tarea](docs/assets/hero.png)

Tu equipo ya paga ChatGPT o Claude. Workaio es donde eso se convierte en otra forma de trabajar: decides qué pasos hace
la IA, entregas tareas enteras a agentes y ves, por el propio trabajo, si se terminó antes.

## Instala con una línea

Necesitas un servidor con Docker, 2 núcleos de CPU, 2 GB de RAM y 20 GB de disco.

```bash
curl -fsSL https://raw.githubusercontent.com/hungga1711/workaio/main/infra/production/install.sh | sh
```

Abre la dirección que muestra, crea tu empresa, invita a tu equipo y conecta una IA en **IA › Conectar**. Una imagen,
un Postgres, sin servicios externos. Copias de seguridad, actualizaciones, HTTPS y todos los ajustes:
[guía de autoalojamiento](infra/production/README.md).

## Qué obtienes

### Rediseña un proceso y mídelo

Elige un trabajo recurrente ("responder un ticket de cliente", "corregir un error reportado"), decide quién hace cada
paso (la IA, una persona, un agente, una aprobación) y pasa a la nueva forma. Workaio compara tiempo hasta terminar,
puntualidad y parte hecha con IA antes y después, con tareas reales, y avisa cuando hay muy pocas para saberlo.

![Un proceso medido antes y después](docs/assets/readme/processes.png)

### Entrega tareas a agentes y míralos trabajar

Asigna una tarea a un flujo. El agente avanza paso a paso, pregunta a una persona cuando duda, espera aprobación donde
lo indicaste y deja el resultado en la tarea. El mapa del agente muestra cada paso, qué entró, qué salió y cuánto esperó.

![La ejecución de un agente en una tarea, paso a paso](docs/assets/readme/agent-map.png)

### Todo lo que el equipo necesita, en un sitio

Inicio muestra quién necesita ayuda, qué espera tu decisión y cómo usó el equipo la IA esta semana. Alrededor: tareas y
proyectos, chat y llamadas, reuniones, solicitudes y aprobaciones, asistencia y permisos, documentos y pizarras.
Pregunta a la IA sobre cualquier cosa; responde con los permisos de quien pregunta.

![Inicio: hoy, la IA esta semana, reuniones, tareas y el equipo](docs/assets/readme/home.png)

### Tu IA, tus datos

- **Cualquier IA:** una clave de API (OpenAI, Anthropic, Gemini…), un servidor compatible con OpenAI, o Claude Code,
  Codex y Ollama en el ordenador de alguien del equipo, conectados con una línea.
- **Tu servidor:** nada se envía a nosotros ni a terceros. Una instalación es una empresa.
- **Una red de seguridad:** los datos sensibles se ocultan o bloquean antes de llegar a una IA, y cada llamada queda
  registrada.
- **Código abierto:** licencia MIT. Úsalo, cámbialo, alójalo para otros.

## Contribuir

```bash
git clone https://github.com/hungga1711/workaio && cd workaio
pnpm install && pnpm build:packages && cp .env.example .env
pnpm infra:up && pnpm migrate
pnpm dev:server                          # backend :4000
pnpm --filter @workaio/web dev         # http://localhost:3000/setup
```

Empieza por [CONTRIBUTING.md](CONTRIBUTING.md) y luego [docs/](docs/README.md) para ver cómo está hecho.
Problemas de seguridad: [SECURITY.md](SECURITY.md).

## Licencia

[MIT](LICENSE)
