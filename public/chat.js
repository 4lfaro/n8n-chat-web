/**
 * n8n Web Chat Client Script
 * Handles WebSocket connection, exponential backoff reconnection,
 * LocalStorage history persistence, auto-scroll, and UI rendering.
 */

(function () {
  'use strict';

  // --- Configuración y Estado de la Aplicación ---
  const STORAGE_KEY_SESSION = 'n8n_chat_session_id';
  const STORAGE_KEY_HISTORY = 'n8n_chat_history_v1';
  const MAX_HISTORY_MESSAGES = 100;

  let ws = null;
  let reconnectAttempts = 0;
  let reconnectTimer = null;
  let isWaitingResponse = false;
  let chatHistory = [];

  // --- Elementos del DOM ---
  const DOM = {
    chatMessages: document.getElementById('chat-messages'),
    chatForm: document.getElementById('chat-form'),
    messageInput: document.getElementById('message-input'),
    sendBtn: document.getElementById('send-btn'),
    statusBadge: document.getElementById('status-badge'),
    statusText: document.getElementById('status-text'),
    typingIndicator: document.getElementById('typing-indicator'),
    clearChatBtn: document.getElementById('clear-chat-btn')
  };

  // --- 1. Inicialización de Sesión ---
  function getOrCreateSessionId() {
    let sessionId = localStorage.getItem(STORAGE_KEY_SESSION);
    if (!sessionId) {
      sessionId = 'sess_' + Date.now().toString(36) + '_' + Math.random().toString(36).substring(2, 9);
      localStorage.setItem(STORAGE_KEY_SESSION, sessionId);
    }
    return sessionId;
  }

  const currentSessionId = getOrCreateSessionId();

  // --- 2. Gestión de Historial (LocalStorage) ---
  function loadHistory() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_HISTORY);
      if (saved) {
        chatHistory = JSON.parse(saved);
      }
    } catch (e) {
      console.warn('Error al cargar historial desde localStorage:', e);
      chatHistory = [];
    }
  }

  function saveMessageToHistory(msgObj) {
    chatHistory.push(msgObj);
    if (chatHistory.length > MAX_HISTORY_MESSAGES) {
      chatHistory = chatHistory.slice(-MAX_HISTORY_MESSAGES);
    }
    try {
      localStorage.setItem(STORAGE_KEY_HISTORY, JSON.stringify(chatHistory));
    } catch (e) {
      console.warn('Error al guardar mensaje en localStorage:', e);
    }
  }

  function clearHistory() {
    if (confirm('¿Estás seguro de que deseas borrar todo el historial de chat?')) {
      chatHistory = [];
      localStorage.removeItem(STORAGE_KEY_HISTORY);
      renderChatMessages();
    }
  }

  // --- 3. Renderizado de Mensajes en la UI ---
  function formatTimestamp(ts) {
    const date = ts ? new Date(ts) : new Date();
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  /**
   * Formatea un texto plano o Markdown básico a HTML seguro
   */
  function formatMarkdown(text) {
    if (!text) return '';
    
    // Escapar HTML peligroso por seguridad
    let escaped = text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    // Bloques de código (```code```)
    escaped = escaped.replace(/```([\s\S]*?)```/g, function (match, p1) {
      return `<pre><code>${p1.trim()}</code></pre>`;
    });

    // Código en línea (`code`)
    escaped = escaped.replace(/`([^`]+)`/g, '<code>$1</code>');

    // Negrita (**texto**)
    escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

    // Cursiva (*texto*)
    escaped = escaped.replace(/\*([^*]+)\*/g, '<em>$1</em>');

    // Saltos de línea
    escaped = escaped.replace(/\n/g, '<br>');

    return escaped;
  }

  function createMessageElement(msgObj) {
    const { sender, text, timestamp } = msgObj;

    const row = document.createElement('div');
    row.className = `message-row ${sender}`;

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';

    if (sender === 'bot') {
      const botHeader = document.createElement('div');
      botHeader.className = 'bot-header';
      botHeader.innerHTML = `
        <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="12" cy="12" r="10"/>
        </svg>
        <span>n8n Workflow</span>
      `;
      bubble.appendChild(botHeader);

      const content = document.createElement('div');
      content.innerHTML = formatMarkdown(text);
      bubble.appendChild(content);
    } else if (sender === 'system') {
      bubble.innerText = text;
    } else {
      bubble.innerText = text;
    }

    const meta = document.createElement('div');
    meta.className = 'message-meta';
    meta.innerText = formatTimestamp(timestamp);

    row.appendChild(bubble);
    row.appendChild(meta);

    return row;
  }

  function renderEmptyState() {
    DOM.chatMessages.innerHTML = `
      <div class="empty-state">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path>
        </svg>
        <h2>Chat listo con n8n</h2>
        <p>Escribe un mensaje para activar tus workflows de n8n desde tu red privada.</p>
      </div>
    `;
  }

  function renderChatMessages() {
    DOM.chatMessages.innerHTML = '';
    if (chatHistory.length === 0) {
      renderEmptyState();
      return;
    }

    const fragment = document.createDocumentFragment();
    chatHistory.forEach(msg => {
      fragment.appendChild(createMessageElement(msg));
    });
    DOM.chatMessages.appendChild(fragment);
    scrollToBottom();
  }

  function appendMessage(msgObj, save = true) {
    // Si la lista estaba vacía, remover el empty state
    const emptyState = DOM.chatMessages.querySelector('.empty-state');
    if (emptyState) {
      DOM.chatMessages.innerHTML = '';
    }

    const el = createMessageElement(msgObj);
    DOM.chatMessages.appendChild(el);
    if (save) {
      saveMessageToHistory(msgObj);
    }
    scrollToBottom();
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      DOM.chatMessages.scrollTop = DOM.chatMessages.scrollHeight;
    });
  }

  // --- 4. Estado de Conexión en la UI ---
  function updateConnectionStatus(status) {
    DOM.statusBadge.className = `status-badge ${status}`;
    if (status === 'connected') {
      DOM.statusText.innerText = 'Conectado';
    } else if (status === 'reconnecting') {
      DOM.statusText.innerText = `Reconectando... (${reconnectAttempts})`;
    } else {
      DOM.statusText.innerText = 'Desconectado';
    }
  }

  function showTypingIndicator(show) {
    isWaitingResponse = show;
    if (show) {
      DOM.typingIndicator.classList.remove('hidden');
      scrollToBottom();
    } else {
      DOM.typingIndicator.classList.add('hidden');
    }
    DOM.sendBtn.disabled = show || ws?.readyState !== WebSocket.OPEN;
  }

  // --- 5. Lógica de Conexión WebSocket ---
  function getWebSocketUrl() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${protocol}//${window.location.host}`;
  }

  function connectWebSocket() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const wsUrl = getWebSocketUrl();
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      console.log('Conexión WebSocket establecida.');
      reconnectAttempts = 0;
      updateConnectionStatus('connected');
      DOM.sendBtn.disabled = isWaitingResponse;

      // Registrar sessionId en la primera conexión
      ws.send(JSON.stringify({
        type: 'ping',
        sessionId: currentSessionId
      }));
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);

        if (data.type === 'pong') {
          return;
        }

        if (data.type === 'reply') {
          showTypingIndicator(false);
          appendMessage({
            sender: 'bot',
            text: data.text,
            timestamp: data.timestamp || Date.now()
          });
        } else if (data.type === 'error') {
          showTypingIndicator(false);
          appendMessage({
            sender: 'system',
            text: `⚠️ ${data.text}`,
            timestamp: data.timestamp || Date.now()
          });
        }
      } catch (err) {
        console.error('Error al procesar mensaje de servidor:', err);
      }
    };

    ws.onclose = () => {
      updateConnectionStatus('reconnecting');
      DOM.sendBtn.disabled = true;
      scheduleReconnect();
    };

    ws.onerror = (err) => {
      console.error('Error en WebSocket:', err);
      ws.close();
    };
  }

  function scheduleReconnect() {
    if (reconnectTimer) clearTimeout(reconnectTimer);

    reconnectAttempts++;
    // Exponential backoff: 1s, 2s, 4s, 8s, max 10s
    const delay = Math.min(1000 * Math.pow(2, reconnectAttempts - 1), 10000);
    console.log(`Reintentando conexión en ${delay / 1000}s (intento #${reconnectAttempts})...`);
    updateConnectionStatus('reconnecting');

    reconnectTimer = setTimeout(() => {
      connectWebSocket();
    }, delay);
  }

  // --- 6. Manejo del Formulario y Envío de Mensajes ---
  function sendMessage() {
    const text = DOM.messageInput.value.trim();
    if (!text) return;

    if (!ws || ws.readyState !== WebSocket.OPEN) {
      appendMessage({
        sender: 'system',
        text: '❌ No hay conexión con el servidor. Esperando reconexión...',
        timestamp: Date.now()
      }, false);
      return;
    }

    // 1. Agregar mensaje del usuario en la UI
    const userMsg = {
      sender: 'user',
      text: text,
      timestamp: Date.now()
    };
    appendMessage(userMsg);

    // 2. Limpiar input y ajustar altura
    DOM.messageInput.value = '';
    adjustTextareaHeight();

    // 3. Mostrar indicador de escritura
    showTypingIndicator(true);

    // 4. Enviar payload por WebSocket
    ws.send(JSON.stringify({
      type: 'message',
      text: text,
      sessionId: currentSessionId
    }));
  }

  function adjustTextareaHeight() {
    const textarea = DOM.messageInput;
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(textarea.scrollHeight, 120) + 'px';
  }

  // --- 7. Listeners de Eventos UI ---
  function setupEventListeners() {
    DOM.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      sendMessage();
    });

    DOM.messageInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    });

    DOM.messageInput.addEventListener('input', adjustTextareaHeight);

    DOM.clearChatBtn.addEventListener('click', clearHistory);
  }

  // --- Startup ---
  function init() {
    loadHistory();
    renderChatMessages();
    setupEventListeners();
    connectWebSocket();
  }

  // Iniciar la app al cargar el DOM
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})();
