# n8n Web Chat Interface (`n8n-chat-web`)

> [!IMPORTANT]
> **DISEÑADO EXCLUSIVAMENTE PARA RED PRIVADA (TAILSCALE / LAN)**
> Este servidor no implementa autenticación propia en WebSocket, en `/n8n-callback` ni en `/api/health` (el cual además reporta el valor de `N8N_WEBHOOK_URL` para diagnóstico). **No lo expongas directamente a Internet público** sin colocar delante un proxy inverso con autenticación y restringir `/n8n-callback` únicamente al host de n8n.

Interfaz de chat web ligera, de un solo proceso **Node.js** (`Express` + `ws`), diseñada para ejecutarse dentro de una red privada (por ejemplo, un contenedor LXC conectado a **Tailscale**) y enviar comandos o conversaciones a workflows de **n8n** *self-hosted* tanto en modo **síncrono** como **asíncrono**.

---

## Estado y Limitaciones

- **Estado actual del repositorio:** `v1.0.0` — Servidor backend (`server.js`), cliente web responsive (`public/`), unidad `systemd` (`chat-n8n.service`) y pruebas automatizadas de integridad.
- **Características principales:**
  - **Único proceso Node.js:** Sirve tanto los archivos estáticos del frontend como el servidor WebSocket (`ws`) en el mismo puerto (`3000` por defecto).
  - **Doble patrón de integración con n8n:**
    1. **Síncrono (respuesta inmediata):** El servidor espera la respuesta HTTP del nodo **"Respond to Webhook"** de n8n (con *timeout* configurable mediante `AbortController`).
    2. **Asíncrono (tareas largas):** n8n responde `200 OK` inmediatamente y, al terminar el flujo, envía un `POST /n8n-callback` con `sessionId` y `reply`.
  - **Resiliencia:** Reconexión automática en el cliente con *Exponential Backoff* (`1 s` hasta `10 s`), *heartbeat* ping/pong cada `30 s` en el servidor y mapeo multi-pestaña por `sessionId`.
  - **Interfaz y persistencia local:** Tema oscuro responsive, renderizado seguro de Markdown básico (con escape previo de HTML), indicador de escritura y almacenamiento en `localStorage` (hasta 100 mensajes por sesión).
- **Limitaciones conocidas:**
  - **Sin autenticación integrada:** Pensado para operar detrás de una VPN privada (Tailscale / WireGuard) o LAN de confianza.
  - **Historial solo en navegador:** El historial no se guarda en base de datos del servidor; vive únicamente en `localStorage` del cliente.
  - **Node.js 18+ requerido:** `server.js` utiliza `fetch` nativo de Node.js.
  - **Variables de entorno por entorno/systemd:** `server.js` lee `process.env.*` directamente (sin dependencia de `dotenv`), por lo que en ejecución manual se pasan en la línea de comando o en la unidad `chat-n8n.service`.

---

## Arquitectura y Patrones de Integración

```mermaid
flowchart LR
    UI["Navegador Web<br/>public/index.html + chat.js<br/>(localStorage + Reconnect)"] <-->|"WebSocket (ws/wss)<br/>sessionId + heartbeat 30s"| SRV["server.js<br/>Express + ws<br/>(Puerto 3000)"]
    SRV -->|"HTTP POST (timeout 30s)<br/>{ text, sessionId }"| N8N["n8n Webhook<br/>N8N_WEBHOOK_URL"]
    N8N -.->|"Patrón 1 (Síncrono)<br/>Respond to Webhook JSON"| SRV
    N8N -.->|"Patrón 2 (Asíncrono)<br/>POST /n8n-callback"| SRV
```

### Estructura del proyecto

```text
.
├── .github/workflows/ci.yml              # CI: verificación de estructura, sintaxis JS y seguridad
├── public/
│   ├── index.html                        # Estructura HTML del panel de chat
│   ├── style.css                         # Estilos responsive y tema oscuro
│   └── chat.js                           # Cliente WebSocket, reconexión y historial localStorage
├── tests/
│   └── test_n8n_chat_artifacts.py        # Pruebas automatizadas de integridad del proyecto
├── server.js                             # Servidor Express + WebSocket + /n8n-callback + /api/health
├── package.json                          # Manifiesto y dependencias (express, ws)
├── chat-n8n.service                      # Plantilla de servicio systemd
├── .env.example                          # Plantilla de variables de entorno
├── CHANGELOG.md                          # Historial de cambios
├── LICENSE                               # Licencia MIT
├── .gitignore                            # Exclusiones de node_modules, logs y secretos
└── README.md                             # Este documento
```

---

## Requisitos y Configuración

- **Runtime:** Node.js `>= 18.0.0` (requerido por `fetch` nativo).
- **Dependencias:** `express` (`^4.19.2`), `ws` (`^8.17.0`).

### Variables de entorno

Puedes tomar [`.env.example`](.env.example) como referencia:

| Variable | Descripción | Valor por defecto |
| :--- | :--- | :--- |
| `PORT` | Puerto HTTP y WebSocket del servidor | `3000` |
| `HOST` | Interfaz de red a escuchar (`0.0.0.0` para acceso en VPN) | `0.0.0.0` |
| `N8N_WEBHOOK_URL` | URL completa del Webhook de n8n a invocar | `http://localhost:5678/webhook/REEMPLAZAR-CON-MI-PATH-REAL` |
| `WEBHOOK_TIMEOUT_MS` | Tiempo máximo de espera en ms para respuestas síncronas | `30000` (30 s) |

---

## Instalación y Uso

### 1. Instalar dependencias

```bash
npm install
```

### 2. Ejecución manual local

Define la URL real de tu webhook de n8n al iniciar el servidor:

```bash
N8N_WEBHOOK_URL="http://localhost:5678/webhook/mi-chat-webhook" npm start
```

Abre en tu navegador `http://localhost:3000` (o `http://<IP-PRIVADA-TAILSCALE>:3000`).

### 3. Verificar estado del servicio (`healthcheck`)

```bash
curl http://localhost:3000/api/health
```

Devuelve estado `online`, número de sesiones WebSocket activas y configuración de timeout.

### 4. Instalación como servicio persistente (`systemd`)

1. Copia el proyecto a `/opt/n8n-chat-web` (o ajusta `WorkingDirectory` en la unidad).
2. Copia `chat-n8n.service` a `/etc/systemd/system/`:
   ```bash
   sudo cp chat-n8n.service /etc/systemd/system/
   ```
3. Edita `/etc/systemd/system/chat-n8n.service` para configurar un usuario sin privilegios recomendado (en lugar de `root`), la ruta real y tu `N8N_WEBHOOK_URL`:
   ```ini
   WorkingDirectory=/opt/n8n-chat-web
   Environment=N8N_WEBHOOK_URL=http://localhost:5678/webhook/TU_PATH_REAL_DE_WEBHOOK
   ```
4. Recarga `systemd`, habilita e inicia el servicio:
   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now chat-n8n.service
   sudo systemctl status chat-n8n.service
   sudo journalctl -u chat-n8n.service -f
   ```

---

## Configuración de Workflows en n8n

### Patrón 1: Síncrono (respuesta en menos de `WEBHOOK_TIMEOUT_MS`)

1. **Nodo Webhook:**
   - **HTTP Method:** `POST`
   - **Respond:** `Using 'Respond to Webhook' Node`
   - **Path:** `mi-chat-webhook`
2. **Nodo Respond to Webhook:**
   - **Respond With:** `JSON`
   - **Response Body:**
     ```json
     {
       "reply": "He procesado tu mensaje: {{ $json.body.text }}"
     }
     ```
   *(El servidor extrae automáticamente el texto en orden de prioridad: `reply`, `text`, `output` o la serialización del objeto).*

### Patrón 2: Asíncrono / Callback (workflows largos)

1. **Nodo Webhook:** Responde `Immediately` (o devuelve un acuse breve) conservando `$json.body.sessionId`.
2. **Nodos de procesamiento:** IA, scraping, reportes, etc.
3. **Nodo HTTP Request final:**
   - **Method:** `POST`
   - **URL:** `http://localhost:3000/n8n-callback`
   - **Body (JSON):**
     ```json
     {
       "sessionId": "={{ $node['Webhook'].json.body.sessionId }}",
       "reply": "Proceso finalizado: {{ $json.result }}"
     }
     ```

---

## Contratos JSON de Mensajes

- **Cliente → Servidor (WebSocket):**
  ```json
  {
    "type": "message",
    "text": "Genera un resumen del servidor",
    "sessionId": "sess_1725000000000_abc123"
  }
  ```
- **Servidor → n8n Webhook (`POST`):**
  ```json
  {
    "text": "Genera un resumen del servidor",
    "sessionId": "sess_1725000000000_abc123"
  }
  ```
- **n8n → Servidor (`POST /n8n-callback`):**
  ```json
  {
    "sessionId": "sess_1725000000000_abc123",
    "reply": "Respuesta enviada de forma asíncrona."
  }
  ```
- **Servidor → Cliente (WebSocket):**
  ```json
  {
    "type": "reply",
    "text": "Texto que se mostrará en la burbuja del asistente",
    "sessionId": "sess_1725000000000_abc123",
    "timestamp": 1725000005000
  }
  ```

---

## Verificación Automatizada

```bash
python3 -m unittest discover -s tests -v
```

---

## Licencia

Distribuido bajo licencia **MIT**. Consulta el archivo [`LICENSE`](LICENSE) para más detalles.
