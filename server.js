const express = require('express');
const http = require('http');
const path = require('path');
const { WebSocketServer } = require('ws');

// --- Configuración y Variables de Entorno ---
const PORT = process.env.PORT || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const N8N_WEBHOOK_URL = process.env.N8N_WEBHOOK_URL || 'http://localhost:5678/webhook/REEMPLAZAR-CON-MI-PATH-REAL';
const WEBHOOK_TIMEOUT_MS = parseInt(process.env.WEBHOOK_TIMEOUT_MS || '30000', 10);

// --- Inicialización del Servidor Express ---
const app = express();
app.use(express.json());

// Servir archivos estáticos desde la carpeta public
app.use(express.static(path.join(__dirname, 'public')));

// Servidor HTTP sobre el cual montaremos los WebSockets
const server = http.createServer(app);

// Servidor WebSocket
const wss = new WebSocketServer({ server });

// Mapeo de sesiones activas: sessionId -> Set<WebSocket>
const activeSessions = new Map();

/**
 * Registra una conexión WebSocket en una sesión específica.
 */
function registerSessionSocket(sessionId, ws) {
  if (!sessionId) return;
  ws.sessionId = sessionId;
  if (!activeSessions.has(sessionId)) {
    activeSessions.set(sessionId, new Set());
  }
  activeSessions.get(sessionId).add(ws);
}

/**
 * Elimina una conexión WebSocket de una sesión.
 */
function removeSessionSocket(ws) {
  const sessionId = ws.sessionId;
  if (sessionId && activeSessions.has(sessionId)) {
    const set = activeSessions.get(sessionId);
    set.delete(ws);
    if (set.size === 0) {
      activeSessions.delete(sessionId);
    }
  }
}

/**
 * Reenvía un mensaje por WebSocket a todas las conexiones asociadas a una sesión.
 * @returns {boolean} true si se entregó al menos a una conexión activa.
 */
function sendToSession(sessionId, payload) {
  if (!sessionId || !activeSessions.has(sessionId)) {
    return false;
  }
  const sockets = activeSessions.get(sessionId);
  let delivered = false;
  const messageString = JSON.stringify(payload);

  for (const clientWs of sockets) {
    if (clientWs.readyState === 1) { // 1 = WebSocket.OPEN
      clientWs.send(messageString);
      delivered = true;
    }
  }
  return delivered;
}

// --- Manejo de Conexiones WebSocket ---
wss.on('connection', (ws) => {
  ws.isAlive = true;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', async (rawMessage) => {
    try {
      const data = JSON.parse(rawMessage.toString());

      // Ping manual desde el cliente
      if (data.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong' }));
        return;
      }

      // Registro explícito o implícito de sesión
      if (data.sessionId) {
        registerSessionSocket(data.sessionId, ws);
      }

      if (data.type === 'message') {
        const { text, sessionId } = data;

        if (!text || !text.trim()) {
          ws.send(JSON.stringify({
            type: 'error',
            text: 'El mensaje no puede estar vacío.',
            sessionId,
            timestamp: Date.now()
          }));
          return;
        }

        // --- Flujo Síncrono con n8n ---
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

        try {
          const response = await fetch(N8N_WEBHOOK_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, sessionId }),
            signal: controller.signal
          });

          clearTimeout(timeoutId);

          if (!response.ok) {
            const errText = await response.text().catch(() => '');
            throw new Error(`n8n respondió con código HTTP ${response.status}: ${errText || response.statusText}`);
          }

          // Analizar la respuesta JSON de n8n
          let n8nResult;
          const rawText = await response.text();
          try {
            n8nResult = JSON.parse(rawText);
          } catch (e) {
            n8nResult = { reply: rawText };
          }

          // Extraer el texto de la respuesta (prioriza reply, luego text, output, etc.)
          const replyText = typeof n8nResult === 'string'
            ? n8nResult
            : (n8nResult.reply || n8nResult.text || n8nResult.output || JSON.stringify(n8nResult));

          // Enviar respuesta por WebSocket al usuario
          sendToSession(sessionId, {
            type: 'reply',
            text: replyText,
            sessionId,
            timestamp: Date.now()
          });

        } catch (error) {
          clearTimeout(timeoutId);
          let errorMessage = 'Error de comunicación con n8n.';
          if (error.name === 'AbortError') {
            errorMessage = `Tiempo de espera agotado (${WEBHOOK_TIMEOUT_MS / 1000}s). El workflow de n8n tardó demasiado en responder.`;
          } else if (error.message) {
            errorMessage = error.message;
          }

          sendToSession(sessionId, {
            type: 'error',
            text: errorMessage,
            sessionId,
            timestamp: Date.now()
          });
        }
      }
    } catch (parseError) {
      console.error('Error al procesar mensaje WebSocket:', parseError.message);
      ws.send(JSON.stringify({
        type: 'error',
        text: 'Formato de mensaje JSON inválido.',
        timestamp: Date.now()
      }));
    }
  });

  ws.on('close', () => {
    removeSessionSocket(ws);
  });

  ws.on('error', (error) => {
    console.error('Error en socket WebSocket:', error.message);
    removeSessionSocket(ws);
  });
});

// Ping interval para detectar sockets muertos
const heartbeatInterval = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      removeSessionSocket(ws);
      return ws.terminate();
    }
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

wss.on('close', () => {
  clearInterval(heartbeatInterval);
});

// --- Endpoint HTTP para Callback Asíncrono ---
// n8n enviará POST a /n8n-callback con {"sessionId": "...", "reply": "..."}
app.post('/n8n-callback', (req, res) => {
  const { sessionId, reply, text } = req.body || {};
  const messageContent = reply || text;

  if (!sessionId) {
    return res.status(400).json({ error: 'Se requiere el parámetro "sessionId".' });
  }

  if (!messageContent) {
    return res.status(400).json({ error: 'Se requiere el parámetro "reply" o "text".' });
  }

  const delivered = sendToSession(sessionId, {
    type: 'reply',
    text: messageContent,
    sessionId,
    timestamp: Date.now()
  });

  return res.json({
    status: 'ok',
    sessionId,
    delivered,
    message: delivered ? 'Mensaje entregado exitosamente vía WebSocket.' : 'Sesión no encontrada o sin clientes conectados.'
  });
});

// Ruta de información/healthcheck
app.get('/api/health', (req, res) => {
  res.json({
    status: 'online',
    activeSessions: activeSessions.size,
    n8nWebhookUrl: N8N_WEBHOOK_URL,
    timeoutMs: WEBHOOK_TIMEOUT_MS
  });
});

// Iniciar servidor
server.listen(PORT, HOST, () => {
  console.log(`=======================================================`);
  console.log(`  n8n Web Chat Server corriendo en http://${HOST}:${PORT}`);
  console.log(`  Target n8n Webhook: ${N8N_WEBHOOK_URL}`);
  console.log(`  Timeout de Webhook: ${WEBHOOK_TIMEOUT_MS}ms`);
  console.log(`  Endpoint Callback:  http://${HOST}:${PORT}/n8n-callback`);
  console.log(`=======================================================`);
});
