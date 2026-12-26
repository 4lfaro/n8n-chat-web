# Changelog

Todos los cambios notables de **n8n Web Chat Interface** se documentarán en este archivo.

El formato está basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/),
y este proyecto adhiere a [Semantic Versioning](https://semver.org/lang/es/).

## [1.0.0] - 2026-12-26

### Agregado
- Servidor `server.js` con Express y WebSocket (`ws`), soporte síncrono hacia n8n, endpoint asíncrono `/n8n-callback`, `heartbeat` cada 30 s y `/api/health`.
- Cliente web en `public/` (`index.html`, `style.css`, `chat.js`) con tema oscuro responsive, reconexión con *Exponential Backoff*, persistencia en `localStorage` y formateo seguro de Markdown básico.
- Unidad `systemd` (`chat-n8n.service`), plantilla `.env.example`, licencia `MIT` y `.gitignore`.
- Documentación técnica revisada con diagramas Mermaid y consideraciones de seguridad para red privada (`README.md`).
- Pruebas automatizadas de integridad (`tests/test_n8n_chat_artifacts.py`) y flujo de CI (`.github/workflows/ci.yml`).
