import { syncLogger } from './logger.js';

/**
 * Normalize a user-entered server address into a WebSocket URL (ws:// or wss://).
 * Accepts bare hostnames ("my-server.ts.net", "192.168.1.50:8080"), http(s)://, or ws(s)://.
 */
export function normalizeServerUrl(rawInput) {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return '';

  let url = trimmed;
  if (/^https:\/\//i.test(url)) {
    url = 'wss://' + url.slice(8);
  } else if (/^http:\/\//i.test(url)) {
    url = 'ws://' + url.slice(7);
  } else if (!/^wss?:\/\//i.test(url)) {
    const isLocalHost = /^(localhost|127\.0\.0\.1|10\.0\.2\.2)(:|\/|$)/i.test(url);
    url = (isLocalHost ? 'ws://' : 'wss://') + url;
  }

  // Trim trailing slash (keep explicit path if present)
  return url.replace(/\/+$/, '');
}

/**
 * Derive HTTP(S) /health URL from a normalized WebSocket URL.
 */
export function getServerHealthUrl(wsUrl) {
  const normalized = normalizeServerUrl(wsUrl);
  if (!normalized) return '';
  let httpUrl = normalized;
  if (/^wss:\/\//i.test(httpUrl)) {
    httpUrl = 'https://' + httpUrl.slice(6);
  } else if (/^ws:\/\//i.test(httpUrl)) {
    httpUrl = 'http://' + httpUrl.slice(5);
  }
  return `${httpUrl}/health`;
}

/**
 * Check if the current environment is a strict HTTPS browser page that blocks ws:// / http://.
 * Note: Android WebView sets MIXED_CONTENT_ALWAYS_ALLOW and usesCleartextTraffic=true.
 */
export function hasMixedContentRisk(wsUrl) {
  if (typeof window === 'undefined') return false;
  const isAndroidApp = !!(window.AndroidBridge && typeof window.AndroidBridge.isNativeApp === 'function');
  if (isAndroidApp) return false;
  const normalized = normalizeServerUrl(wsUrl);
  if (!/^ws:\/\//i.test(normalized)) return false;
  const isPageHttps = window.location?.protocol === 'https:';
  const isLocal = /^ws:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(normalized);
  return isPageHttps && !isLocal;
}

/**
 * Test connectivity to a sync server via its /health endpoint.
 */
export async function testServerConnection(rawUrl, timeoutMs = 5000) {
  const normalizedWs = normalizeServerUrl(rawUrl);
  if (!normalizedWs) {
    return { ok: false, error: 'Please enter a server URL.' };
  }

  const mixedContent = hasMixedContentRisk(normalizedWs);
  const healthUrl = getServerHealthUrl(normalizedWs);
  const start = Date.now();

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const res = await fetch(healthUrl, {
      method: 'GET',
      cache: 'no-store',
      signal: controller ? controller.signal : undefined
    });
    if (timer) clearTimeout(timer);

    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return {
        ok: false,
        normalizedUrl: normalizedWs,
        latencyMs,
        mixedContent,
        error: `Server responded with HTTP ${res.status}`
      };
    }

    const data = await res.json();
    const clockDriftMs = typeof data.serverTime === 'number' ? Math.abs(data.serverTime - Date.now()) : 0;

    return {
      ok: data.status === 'ok',
      normalizedUrl: normalizedWs,
      latencyMs,
      version: data.version || '1.0.0',
      syncEnabled: !!data.syncEnabled,
      signalingEnabled: data.signalingEnabled !== false,
      storedRooms: data.storedRooms || 0,
      serverTime: data.serverTime || null,
      clockDriftMs,
      mixedContent
    };
  } catch (err) {
    if (timer) clearTimeout(timer);
    let error = 'Server not reachable';
    if (err && err.name === 'AbortError') {
      error = 'Connection timed out (5s)';
    } else if (mixedContent) {
      error = 'Blocked by browser: HTTPS pages require wss:// / https:// (tip: enable TLS on your server)';
    } else if (err && err.message) {
      error = `Server not reachable (${err.message})`;
    }
    return {
      ok: false,
      normalizedUrl: normalizedWs,
      mixedContent,
      error
    };
  }
}

/**
 * Network-agnostic persistent WebSocket client for a self-hosted Simple Lists Sync Server.
 *
 * - If a server URL is configured and reachable, connects and syncs automatically.
 * - If unreachable, backs off quietly without intrusive errors and reconnects on focus/online.
 * - Completely independent of P2P WebRTC sync so both can operate side by side seamlessly.
 */
class ServerSyncClient {
  constructor() {
    this.serverUrl = '';
    this.roomId = null;
    this.authToken = null;
    this.peerId = null;

    this.ws = null;
    this.status = 'unconfigured'; // 'unconfigured' | 'connecting' | 'connected' | 'unreachable' | 'auth_error'
    this.error = null;
    this.serverVersion = null;
    this.serverListCount = null;
    this.lastSyncAt = null;
    this.clockDriftMs = 0;

    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.isExplicitlyStopped = true;

    this.statusListeners = new Set();
    this.messageListeners = new Set();

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.handleNetworkReturn('network_online');
      });
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          this.handleNetworkReturn('foreground_resume');
        }
      });
      window.addEventListener('focus', () => {
        if (this.status === 'unreachable') {
          this.handleNetworkReturn('window_focus');
        }
      });
    }
  }

  getStatus() {
    return {
      configured: !!this.serverUrl,
      serverUrl: this.serverUrl,
      status: this.status,
      error: this.error,
      serverVersion: this.serverVersion,
      serverListCount: this.serverListCount,
      lastSyncAt: this.lastSyncAt,
      clockDriftMs: this.clockDriftMs,
      mixedContentWarning: hasMixedContentRisk(this.serverUrl)
    };
  }

  onStatusChange(callback) {
    this.statusListeners.add(callback);
    callback(this.getStatus());
    return () => this.statusListeners.delete(callback);
  }

  onMessage(callback) {
    this.messageListeners.add(callback);
    return () => this.messageListeners.delete(callback);
  }

  notifyStatus() {
    const info = this.getStatus();
    for (const listener of this.statusListeners) {
      try {
        listener(info);
      } catch (err) {
        syncLogger.error('SERVER', `Status listener error: ${err.message}`);
      }
    }
  }

  notifyMessage(msg) {
    for (const listener of this.messageListeners) {
      try {
        listener(msg);
      } catch (err) {
        syncLogger.error('SERVER', `Message listener error: ${err.message}`);
      }
    }
  }

  setLastSyncAt(timestamp) {
    this.lastSyncAt = timestamp || Date.now();
    this.notifyStatus();
  }

  connect({ serverUrl, roomId, authToken, peerId }) {
    const normalized = normalizeServerUrl(serverUrl);
    this.serverUrl = normalized;
    this.roomId = roomId || null;
    this.authToken = authToken || null;
    this.peerId = peerId || 'client';

    if (!normalized || !this.roomId) {
      this.disconnect();
      return;
    }

    this.isExplicitlyStopped = false;
    this.reconnectAttempts = 0;
    this.openSocket();
  }

  disconnect() {
    this.isExplicitlyStopped = true;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.heartbeatTimer);

    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.onmessage = null;
        this.ws.close();
      } catch {}
      this.ws = null;
    }

    this.status = this.serverUrl ? 'unreachable' : 'unconfigured';
    this.error = null;
    this.notifyStatus();
  }

  openSocket() {
    if (this.isExplicitlyStopped || !this.serverUrl || !this.roomId) return;
    clearTimeout(this.reconnectTimer);
    clearInterval(this.heartbeatTimer);

    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.close();
      } catch {}
      this.ws = null;
    }

    this.status = 'connecting';
    this.error = null;
    this.notifyStatus();

    syncLogger.info('SERVER', `Connecting to sync server ${this.serverUrl}...`);

    try {
      const ws = new WebSocket(this.serverUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws) return;
        this.reconnectAttempts = 0;
        syncLogger.debug('SERVER', 'Sync server WebSocket open, authenticating room...');
        this.sendRaw({
          type: 'join',
          roomId: this.roomId,
          peerId: `${this.peerId}:sync`,
          authToken: this.authToken,
          role: 'sync'
        });

        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = setInterval(() => {
          if (this.ws === ws && ws.readyState === WebSocket.OPEN) {
            this.sendRaw({ type: 'ping' });
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws) return;
        try {
          const msg = JSON.parse(event.data);
          this.handleMessage(msg);
        } catch (err) {
          syncLogger.warn('SERVER', `Malformed message from sync server: ${err.message}`);
        }
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        clearInterval(this.heartbeatTimer);
        this.ws = null;
        if (!this.isExplicitlyStopped && this.status !== 'auth_error') {
          this.status = 'unreachable';
          this.error = 'Server currently unreachable';
          this.notifyStatus();
          this.scheduleReconnect();
        }
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        if (this.status !== 'auth_error') {
          this.status = 'unreachable';
          this.error = hasMixedContentRisk(this.serverUrl)
            ? 'HTTPS page blocked insecure ws:// connection — use wss://'
            : 'Server currently unreachable';
          this.notifyStatus();
        }
      };
    } catch (err) {
      this.status = 'unreachable';
      this.error = err.message || 'Unable to connect to server';
      this.notifyStatus();
      this.scheduleReconnect();
    }
  }

  handleMessage(msg) {
    if (!msg || !msg.type) return;

    if (typeof msg.serverTime === 'number') {
      this.clockDriftMs = Math.abs(msg.serverTime - Date.now());
    }

    switch (msg.type) {
      case 'server-hello': {
        this.status = 'connected';
        this.error = null;
        this.serverVersion = msg.version || '2.0.0';
        this.serverListCount = typeof msg.listCount === 'number' ? msg.listCount : null;
        syncLogger.success('SERVER', `Connected to sync server (v${this.serverVersion}, ${this.serverListCount ?? 0} lists)`);
        this.notifyStatus();
        this.notifyMessage({ type: 'server_connected', ...msg });
        break;
      }

      case 'sync_error': {
        syncLogger.error('SERVER', `Sync server error (${msg.code}): ${msg.message}`);
        if (msg.code === 'auth_failed') {
          this.status = 'auth_error';
          this.error = 'Shared phrase does not match the room token stored on this server.';
          this.notifyStatus();
        } else {
          this.error = msg.message || 'Sync error';
          this.notifyStatus();
        }
        this.notifyMessage(msg);
        break;
      }

      case 'server_sync_state':
      case 'server_sync_ack':
      case 'server_mutation':
      case 'server_mutation_ack': {
        if (typeof msg.listCount === 'number') {
          this.serverListCount = msg.listCount;
        }
        this.lastSyncAt = Date.now();
        this.notifyStatus();
        this.notifyMessage(msg);
        break;
      }

      case 'pong':
        break;
    }
  }

  scheduleReconnect() {
    if (this.isExplicitlyStopped || !this.serverUrl || !this.roomId || this.status === 'auth_error') return;

    this.reconnectAttempts++;
    const isBackground = typeof document !== 'undefined' && document.hidden;
    const base = isBackground ? 8000 : 2500;
    const maxDelay = isBackground ? 120000 : 45000;
    const delay = Math.min(base * Math.pow(1.6, Math.min(this.reconnectAttempts, 8)), maxDelay);

    syncLogger.debug('SERVER', `Sync server retry #${this.reconnectAttempts} in ${Math.round(delay / 1000)}s`);
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.openSocket();
    }, delay);
  }

  handleNetworkReturn(reason) {
    if (this.isExplicitlyStopped || !this.serverUrl || !this.roomId || this.status === 'auth_error') return;
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      syncLogger.debug('SERVER', `Checking sync server on ${reason}...`);
      this.reconnectAttempts = 0;
      this.openSocket();
    }
  }

  isConnected() {
    return this.status === 'connected' && this.ws && this.ws.readyState === WebSocket.OPEN;
  }

  sendRaw(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  pullState() {
    if (!this.isConnected()) return false;
    return this.sendRaw({
      type: 'server_sync_pull',
      roomId: this.roomId,
      authToken: this.authToken
    });
  }

  pushState(lists) {
    if (!this.isConnected()) return false;
    return this.sendRaw({
      type: 'server_sync_push',
      roomId: this.roomId,
      authToken: this.authToken,
      lists
    });
  }

  sendMutation(mutation) {
    if (!this.isConnected()) return false;
    return this.sendRaw({
      type: 'server_mutation',
      roomId: this.roomId,
      authToken: this.authToken,
      mutation
    });
  }

  triggerSyncNow() {
    if (!this.serverUrl || !this.roomId) return false;
    if (this.isConnected()) {
      return true;
    }
    this.reconnectAttempts = 0;
    this.openSocket();
    return false;
  }
}

export const serverSync = new ServerSyncClient();
