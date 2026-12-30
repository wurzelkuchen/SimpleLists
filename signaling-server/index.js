/**
 * Simple Lists Combined Signaling & Persistent JSON Sync Server
 *
 * Responsibilities:
 * 1. WebRTC Signaling (in-memory):
 *    - Room management for peer discovery & SDP/ICE routing
 * 2. Persistent JSON Sync (on-disk, one JSON file per room):
 *    - Deterministic LWW merge matching Simple Lists clients
 *    - SHA-256 room auth token verification
 *    - Atomic writes (.tmp + rename) & rolling daily backups
 *    - Real-time mutation / state fan-out to other connected clients in the room
 * 3. Health & CORS / Private Network Access support for HTTPS PWAs & native apps
 */

const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const { JsonSyncStore, sanitizeRoomId } = require('./syncStore');

const DEFAULT_PORT = parseInt(process.env.PORT || '8080', 10);
const MAX_MESSAGE_SIZE = 10 * 1024 * 1024; // 10 MB limit for full state snapshots
const HEARTBEAT_INTERVAL = 30000; // 30s
const SERVER_VERSION = '2.0.0';

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
}

function createServer(options = {}) {
  const syncStore = new JsonSyncStore(options.dataDir);

  // In-memory WebRTC signaling rooms: Map<roomId, Map<peerId, { ws, joinedAt }>>
  const rooms = new Map();

  // In-memory persistent-sync subscribers: Map<roomId, Set<ws>>
  const syncRooms = new Map();

  // Map<ws, { roomId, peerId, role, authToken, isAlive }>
  const clients = new Map();

  const server = http.createServer((req, res) => {
    setCorsHeaders(res);

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlPath = (req.url || '/').split('?')[0];

    if (urlPath === '/health' || urlPath === '/') {
      let totalPeers = 0;
      for (const room of rooms.values()) {
        totalPeers += room.size;
      }
      let totalSyncClients = 0;
      for (const subSet of syncRooms.values()) {
        totalSyncClients += subSet.size;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'ok',
        version: SERVER_VERSION,
        syncEnabled: true,
        signalingEnabled: true,
        serverTime: Date.now(),
        activeRooms: rooms.size,
        connectedPeers: totalPeers,
        connectedSyncClients: totalSyncClients,
        storedRooms: syncStore.getStoredRoomCount(),
        timestamp: Date.now()
      }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  const wss = new WebSocketServer({
    server,
    maxPayload: MAX_MESSAGE_SIZE
  });

  function sendJson(ws, payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(payload));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  function broadcastToRoom(roomId, message, senderWs = null) {
    const room = rooms.get(roomId);
    if (!room) return;
    const payload = JSON.stringify(message);
    for (const client of room.values()) {
      if (client.ws !== senderWs && client.ws.readyState === WebSocket.OPEN) {
        try {
          client.ws.send(payload);
        } catch {
          // Handled on close
        }
      }
    }
  }

  function broadcastToSyncRoom(roomId, message, senderWs = null) {
    const subs = syncRooms.get(roomId);
    if (!subs) return;
    const payload = JSON.stringify(message);
    for (const ws of subs) {
      if (ws !== senderWs && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(payload);
        } catch {
          // Handled on close
        }
      }
    }
  }

  function sendToPeer(roomId, targetPeerId, message) {
    const room = rooms.get(roomId);
    if (!room) return false;
    const targetClient = room.get(targetPeerId);
    if (targetClient && targetClient.ws.readyState === WebSocket.OPEN) {
      try {
        targetClient.ws.send(JSON.stringify(message));
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  function detachClientFromRoom(ws) {
    const clientInfo = clients.get(ws);
    if (!clientInfo) return;

    const { roomId, peerId, role } = clientInfo;

    if (roomId && peerId && role !== 'sync') {
      const room = rooms.get(roomId);
      if (room) {
        const entry = room.get(peerId);
        if (entry && entry.ws === ws) {
          room.delete(peerId);
          broadcastToRoom(roomId, {
            type: 'peer-left',
            peerId
          });
        }
        if (room.size === 0) {
          rooms.delete(roomId);
        }
      }
    }

    if (roomId) {
      const subs = syncRooms.get(roomId);
      if (subs) {
        subs.delete(ws);
        if (subs.size === 0) {
          syncRooms.delete(roomId);
        }
      }
    }

    clientInfo.roomId = null;
    clientInfo.peerId = null;
    clientInfo.role = 'signaling';
    clientInfo.authToken = null;
  }

  function removeClient(ws) {
    detachClientFromRoom(ws);
    clients.delete(ws);
  }

  wss.on('connection', (ws) => {
    const clientInfo = {
      roomId: null,
      peerId: null,
      role: 'signaling',
      authToken: null,
      isAlive: true
    };
    clients.set(ws, clientInfo);

    ws.on('pong', () => {
      clientInfo.isAlive = true;
    });

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        sendJson(ws, { type: 'error', message: 'Invalid JSON payload' });
        return;
      }

      if (!msg || typeof msg.type !== 'string') {
        sendJson(ws, { type: 'error', message: 'Missing message type' });
        return;
      }

      switch (msg.type) {
        case 'ping': {
          sendJson(ws, { type: 'pong', timestamp: Date.now(), serverTime: Date.now() });
          break;
        }

        case 'join': {
          const { roomId, peerId, role, authToken, syncEnabled } = msg;
          const safeId = sanitizeRoomId(roomId);
          if (!safeId || !peerId || typeof peerId !== 'string') {
            sendJson(ws, { type: 'error', message: 'Valid roomId and peerId are required strings' });
            return;
          }

          // Leave previous room if switching
          if (clientInfo.roomId && (clientInfo.roomId !== safeId || clientInfo.peerId !== peerId)) {
            detachClientFromRoom(ws);
          }

          const effectiveRole = role === 'sync' ? 'sync' : (role === 'both' ? 'both' : 'signaling');
          const wantsSync = effectiveRole === 'sync' || effectiveRole === 'both' || !!syncEnabled;

          if (wantsSync) {
            const roomCheck = syncStore.getRoomState(safeId, authToken);
            if (!roomCheck.ok) {
              sendJson(ws, {
                type: 'sync_error',
                code: roomCheck.code,
                message: roomCheck.message
              });
              return;
            }

            clientInfo.roomId = safeId;
            clientInfo.peerId = peerId;
            clientInfo.role = effectiveRole;
            clientInfo.authToken = authToken || null;

            if (!syncRooms.has(safeId)) {
              syncRooms.set(safeId, new Set());
            }
            syncRooms.get(safeId).add(ws);

            sendJson(ws, {
              type: 'server-hello',
              version: SERVER_VERSION,
              syncEnabled: true,
              roomId: safeId,
              serverTime: Date.now(),
              listCount: roomCheck.listCount,
              updatedAt: roomCheck.updatedAt
            });
          } else {
            clientInfo.roomId = safeId;
            clientInfo.peerId = peerId;
            clientInfo.role = effectiveRole;
            clientInfo.authToken = authToken || null;
          }

          // Register in WebRTC signaling peer table unless sync-only
          if (effectiveRole !== 'sync') {
            if (!rooms.has(safeId)) {
              rooms.set(safeId, new Map());
            }
            const room = rooms.get(safeId);
            const existingPeers = Array.from(room.keys()).filter(id => id !== peerId);
            room.set(peerId, { ws, joinedAt: Date.now() });

            sendJson(ws, {
              type: 'peer-list',
              roomId: safeId,
              myPeerId: peerId,
              peers: existingPeers
            });

            broadcastToRoom(safeId, {
              type: 'peer-joined',
              peerId
            }, ws);
          }
          break;
        }

        // --- Persistent JSON Sync Messages ---

        case 'server_sync_pull': {
          const roomId = sanitizeRoomId(msg.roomId || clientInfo.roomId);
          const token = msg.authToken !== undefined ? msg.authToken : clientInfo.authToken;
          if (!roomId) {
            sendJson(ws, { type: 'sync_error', code: 'not_joined', message: 'Not joined to a room' });
            return;
          }
          const result = syncStore.getRoomState(roomId, token);
          if (!result.ok) {
            sendJson(ws, { type: 'sync_error', code: result.code, message: result.message });
            return;
          }
          sendJson(ws, {
            type: 'server_sync_state',
            roomId,
            lists: result.lists,
            updatedAt: result.updatedAt,
            serverTime: Date.now(),
            requestId: msg.requestId || null
          });
          break;
        }

        case 'server_sync_push': {
          const roomId = sanitizeRoomId(msg.roomId || clientInfo.roomId);
          const token = msg.authToken !== undefined ? msg.authToken : clientInfo.authToken;
          if (!roomId) {
            sendJson(ws, { type: 'sync_error', code: 'not_joined', message: 'Not joined to a room' });
            return;
          }
          const result = syncStore.mergeState(roomId, token, msg.lists);
          if (!result.ok) {
            sendJson(ws, { type: 'sync_error', code: result.code, message: result.message });
            return;
          }

          const now = Date.now();
          sendJson(ws, {
            type: 'server_sync_ack',
            roomId,
            updatedAt: result.updatedAt,
            serverTime: now,
            serverHadNewerData: result.serverHadNewerData,
            lists: result.serverHadNewerData ? result.lists : undefined,
            listCount: result.lists.filter(l => l.status !== 'deleted').length,
            requestId: msg.requestId || null
          });

          if (result.changed) {
            broadcastToSyncRoom(roomId, {
              type: 'server_sync_state',
              roomId,
              lists: result.lists,
              updatedAt: result.updatedAt,
              serverTime: now,
              fromPeerId: clientInfo.peerId || 'server'
            }, ws);
          }
          break;
        }

        case 'server_mutation': {
          const roomId = sanitizeRoomId(msg.roomId || clientInfo.roomId);
          const token = msg.authToken !== undefined ? msg.authToken : clientInfo.authToken;
          if (!roomId) {
            sendJson(ws, { type: 'sync_error', code: 'not_joined', message: 'Not joined to a room' });
            return;
          }
          const result = syncStore.applyMutation(roomId, token, msg.mutation);
          if (!result.ok) {
            sendJson(ws, { type: 'sync_error', code: result.code, message: result.message });
            return;
          }

          const now = Date.now();
          sendJson(ws, {
            type: 'server_mutation_ack',
            roomId,
            updatedAt: result.updatedAt,
            serverTime: now,
            changed: result.changed,
            requestId: msg.requestId || null
          });

          if (result.changed) {
            broadcastToSyncRoom(roomId, {
              type: 'server_mutation',
              roomId,
              mutation: msg.mutation,
              updatedAt: result.updatedAt,
              serverTime: now,
              fromPeerId: clientInfo.peerId || 'server'
            }, ws);
          }
          break;
        }

        // --- WebRTC Signaling Messages ---

        case 'offer': {
          const { targetPeerId, offer } = msg;
          if (!clientInfo.roomId || !clientInfo.peerId) {
            sendJson(ws, { type: 'error', message: 'Not joined to any room' });
            return;
          }
          if (!targetPeerId || !offer) {
            sendJson(ws, { type: 'error', message: 'targetPeerId and offer required' });
            return;
          }
          sendToPeer(clientInfo.roomId, targetPeerId, {
            type: 'offer',
            senderPeerId: clientInfo.peerId,
            offer
          });
          break;
        }

        case 'answer': {
          const { targetPeerId, answer } = msg;
          if (!clientInfo.roomId || !clientInfo.peerId) {
            sendJson(ws, { type: 'error', message: 'Not joined to any room' });
            return;
          }
          if (!targetPeerId || !answer) {
            sendJson(ws, { type: 'error', message: 'targetPeerId and answer required' });
            return;
          }
          sendToPeer(clientInfo.roomId, targetPeerId, {
            type: 'answer',
            senderPeerId: clientInfo.peerId,
            answer
          });
          break;
        }

        case 'ice-candidate': {
          const { targetPeerId, candidate } = msg;
          if (!clientInfo.roomId || !clientInfo.peerId) {
            sendJson(ws, { type: 'error', message: 'Not joined to any room' });
            return;
          }
          if (!targetPeerId || !candidate) {
            sendJson(ws, { type: 'error', message: 'targetPeerId and candidate required' });
            return;
          }
          sendToPeer(clientInfo.roomId, targetPeerId, {
            type: 'ice-candidate',
            senderPeerId: clientInfo.peerId,
            candidate
          });
          break;
        }

        case 'leave': {
          detachClientFromRoom(ws);
          sendJson(ws, { type: 'left' });
          break;
        }

        default:
          sendJson(ws, { type: 'error', message: `Unknown message type: ${msg.type}` });
      }
    });

    ws.on('close', () => {
      removeClient(ws);
    });

    ws.on('error', () => {
      removeClient(ws);
    });
  });

  // Periodic heartbeat to terminate dead sockets
  const heartbeatInterval = setInterval(() => {
    for (const [ws, info] of clients.entries()) {
      if (!info.isAlive) {
        removeClient(ws);
        ws.terminate();
      } else {
        info.isAlive = false;
        try {
          ws.ping();
        } catch {
          removeClient(ws);
        }
      }
    }
  }, HEARTBEAT_INTERVAL);
  heartbeatInterval.unref();

  wss.on('close', () => {
    clearInterval(heartbeatInterval);
  });

  return { server, wss, rooms, syncRooms, clients, syncStore };
}

const defaultInstance = createServer();

if (require.main === module) {
  defaultInstance.server.listen(DEFAULT_PORT, '0.0.0.0', () => {
    console.log(`Simple Lists Sync & Signaling Server v${SERVER_VERSION} listening on port ${DEFAULT_PORT}`);
    console.log(`JSON data directory: ${defaultInstance.syncStore.dataDir}`);
  });
}

module.exports = {
  ...defaultInstance,
  createServer
};
