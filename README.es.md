<a href="https://workaio.hungga1711.dev/live-demo"><img src="docs/assets/hero.png" alt="Workaio. El trabajo, rediseñado con IA. Workaio: procesos rediseñados con IA, un proceso medido antes y después, y la ejecución de un agente en una tarea"></a>

<p align="center">
  <a href="https://workaio.hungga1711.dev/live-demo"><img alt="Prueba la demo" src="https://img.shields.io/badge/Prueba%20la%20demo-4F46E5?style=for-the-badge" height="40"></a>
  &nbsp;&nbsp;
  <a href="#install"><img alt="Instala con una línea" src="https://img.shields.io/badge/Instala%20con%20una%20l%C3%ADnea-475569?style=for-the-badge" height="40"></a>
</p>

<p align="center"><sub>La demo se abre en tu navegador con una empresa de ejemplo. Sin registro.</sub></p>

<p align="center">
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <a href="https://github.com/hungga1711/workaio/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/hungga1711/workaio?style=flat"></a>
  <a href="https://github.com/hungga1711/workaio/pkgs/container/workaio"><img alt="Docker image" src="https://img.shields.io/badge/ghcr.io-workaio-blue?logo=docker"></a>
  <br>
  <a href="README.md">English</a> · <a href="README.vi.md">Tiếng Việt</a> · <a href="README.zh.md">中文</a>
</p>

Tu equipo ya paga ChatGPT o Claude. Casi siempre vive en una pestaña del navegador, al lado del trabajo. **Workaio lo mete dentro del trabajo:** decides qué pasos hace la IA, entregas tareas enteras a agentes y lees el resultado en tus propias tareas en lugar de suponerlo.

## Qué hace

### 1 · Rediseña un proceso y mídelo

Toma un trabajo que se repite: responder un ticket, corregir un error, escribir un anuncio. Decide quién hace cada paso ahora (la IA, una persona, un agente, una aprobación) y pasa a la nueva forma. Workaio compara tiempo hasta terminar, puntualidad, parte hecha con IA y retrabajo, antes y después, con tareas reales, y te avisa cuando hay muy pocas para saberlo.

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/processes"><img src="docs/assets/readme/process.png" alt="Rediseña un proceso y mídelo"></a>

### 2 · Entrega una tarea a un agente y mira cada paso

Asigna una tarea a un flujo (incluye 22 plantillas, o crea el tuyo). El agente avanza paso a paso, pregunta a una persona cuando duda, se detiene para una aprobación donde lo indicaste y deja el resultado en la tarea. El mapa muestra qué entró, qué salió y cuánto esperó cada paso a una persona.

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/workflows"><img src="docs/assets/readme/agents.png" alt="Entrega una tarea a un agente y mira cada paso"></a>

### 3 · Pregunta sobre tu propia empresa

Pregunta con tus palabras. Lee tus tareas, documentos, reuniones y chat **con los permisos de quien pregunta**, muestra sus fuentes y pide permiso antes de cambiar nada.

<a href="https://workaio.hungga1711.dev/live-demo/app/ai/ask"><img src="docs/assets/readme/ask.png" alt="Pregunta sobre tu propia empresa"></a>

### 4 · Y el espacio de trabajo alrededor

Un solo lugar para el trabajo en sí, para que la IA tenga algo real con lo que trabajar.

<a href="https://workaio.hungga1711.dev/live-demo/app/work/tasks"><img src="docs/assets/readme/board.png" alt="Y el espacio de trabajo alrededor"></a>

<table>
<tr><td><b>Tareas y proyectos</b></td><td>Tablero, lista, Gantt, objetivos, campos personalizados</td></tr>
<tr><td><b>Chat y llamadas</b></td><td>Canales, hilos, mensajes directos, voz y vídeo</td></tr>
<tr><td><b>Reuniones</b></td><td>Orden del día, acta, acciones que se convierten en tareas</td></tr>
<tr><td><b>Documentos y pizarras</b></td><td>Páginas con edición en vivo, pizarras Excalidraw</td></tr>
<tr><td><b>Solicitudes y aprobaciones</b></td><td>Permisos, compras, decisiones con historial</td></tr>
<tr><td><b>Tiempo</b></td><td>Asistencia, permisos, festivos</td></tr>
</table>

<sub>Las imágenes son de la empresa de ejemplo de la demo.</sub>

## Tu IA, tu servidor

- **Cualquier IA.** Una clave de API (OpenAI, Anthropic, Gemini…), un servidor compatible con OpenAI, o Claude Code, Codex y Ollama en el ordenador de alguien del equipo, conectados con una línea.
- **Nada sale de tu servidor.** Sin telemetría, sin cuenta con nosotros. Una instalación es una empresa.
- **Una red de seguridad para datos sensibles.** Documentos de identidad, tarjetas, secretos y tus propias palabras clave se avisan, se ocultan o se bloquean antes de llegar a una IA.
- **Nadie lee los prompts de nadie.** Los responsables ven cómo se usa la IA y si ayuda, nunca el texto.
- **Licencia MIT.** Úsalo, cámbialo, alójalo para otros. English, Tiếng Việt, 中文, Español.

<a name="install"></a>

## Instalación

```bash
curl -fsSL https://raw.githubusercontent.com/hungga1711/workaio/main/infra/production/install.sh | sh
```

Necesitas un servidor con Docker, 2 núcleos de CPU, 2 GB de RAM y 20 GB de disco.

1. Ejecuta la línea de arriba. Pide tu dominio y lo arranca todo: una imagen, un Postgres, HTTPS incluido.
2. Abre la dirección que muestra y crea tu empresa.
3. Conecta una IA en **IA › Conectar** e invita a tu equipo.

¿Quieres mirar primero? [Llénalo con una empresa de ejemplo](infra/production/README.md) con un comando. Copias de seguridad, actualizaciones y todos los ajustes están en la [guía de autoalojamiento](infra/production/README.md).

## Preguntas

<details>
<summary><b>¿Hay que pagar algo?</b></summary>

No. Workaio tiene licencia MIT y no hay plan de pago. Pagas tu servidor y la IA que conectes; un modelo local no cuesta nada.

</details>

<details>
<summary><b>¿Funciona sin IA?</b></summary>

Tareas, chat, documentos, reuniones y tiempo funcionan por sí solos. Procesos, agentes y Preguntar necesitan una IA conectada, y lo dicen hasta que la haya.

</details>

<details>
<summary><b>¿A dónde van mis datos?</b></summary>

A ningún sitio. Se quedan en la base de datos Postgres de tu servidor. Lo que envías a una IA va a la IA que elegiste, y a nadie más.

</details>

<details>
<summary><b>¿Se puede vigilar el uso de IA del equipo?</b></summary>

Solo si un administrador activa AI Insights y cada persona conecta la extensión del navegador por sí misma. Cada uno ve todo lo que se registra sobre él, y nadie más que la persona lee sus prompts.

</details>

## Contribuir

```bash
git clone https://github.com/hungga1711/workaio && cd workaio
pnpm install && pnpm build:packages && cp .env.example .env
pnpm infra:up && pnpm migrate
pnpm dev:server                          # backend :4000
pnpm --filter @workaio/web dev           # http://localhost:3000/setup
```

Empieza por [CONTRIBUTING.md](CONTRIBUTING.md) y luego [docs/](docs/README.md) para ver cómo está hecho. Problemas de seguridad: [SECURITY.md](SECURITY.md).

## Licencia

[MIT](LICENSE)
