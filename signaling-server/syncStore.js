/**
 * Simple Lists Persistent JSON Sync Store
 *
 * Stores each room's merged state as a clean, human-readable JSON file
 * with atomic writes (tmp + rename), SHA-256 room auth verification,
 * deterministic LWW merging (matching web/src/stores/listStore.js),
 * folder & item tombstones, and automatic rolling daily backups.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_DAILY_BACKUPS = 14;

function normalizePriority(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
  }
  return null;
}

function isRemoteWinning(remoteUpdatedAt, remoteId, localUpdatedAt, localId) {
  const rAt = Number(remoteUpdatedAt) || 0;
  const lAt = Number(localUpdatedAt) || 0;
  if (rAt > lAt) return true;
  if (rAt < lAt) return false;
  return String(remoteId || '') > String(localId || '');
}

function sanitizeRoomId(roomId) {
  if (typeof roomId !== 'string') return null;
  const trimmed = roomId.trim();
  if (!trimmed || trimmed.length > 128) return null;
  if (!/^[a-zA-Z0-9_-]+$/.test(trimmed)) return null;
  return trimmed;
}

function hashAuthToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function safeCompareHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) {
    return false;
  }
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

function cloneFolder(f) {
  return {
    id: f.id,
    name: typeof f.name === 'string' ? f.name : '',
    parentId: f.parentId || null,
    position: Number(f.position) || 0,
    isCollapsed: !!f.isCollapsed,
    status: f.status === 'deleted' ? 'deleted' : 'active',
    createdAt: Number(f.createdAt) || 0,
    updatedAt: Number(f.updatedAt) || 0
  };
}

function cloneItem(i) {
  return {
    id: i.id,
    text: typeof i.text === 'string' ? i.text : '',
    details: typeof i.details === 'string' ? i.details : '',
    priority: normalizePriority(i.priority),
    folderId: i.folderId || null,
    status: i.status || 'open',
    position: Number(i.position) || 0,
    createdAt: Number(i.createdAt) || 0,
    updatedAt: Number(i.updatedAt) || 0
  };
}

function cloneList(l) {
  return {
    id: l.id,
    name: typeof l.name === 'string' ? l.name : 'Untitled List',
    status: l.status === 'deleted' ? 'deleted' : 'active',
    createdAt: Number(l.createdAt) || 0,
    updatedAt: Number(l.updatedAt) || 0,
    folders: Array.isArray(l.folders) ? l.folders.filter(f => f && f.id).map(cloneFolder) : [],
    items: Array.isArray(l.items) ? l.items.filter(i => i && i.id).map(cloneItem) : []
  };
}

function mergeSingleList(localList, remoteList) {
  let changed = false;
  let localHadNewer = false;

  // 1. List metadata
  if (isRemoteWinning(remoteList.updatedAt, remoteList.id, localList.updatedAt, localList.id)) {
    localList.name = remoteList.name;
    localList.status = remoteList.status === 'deleted' ? 'deleted' : 'active';
    localList.updatedAt = Number(remoteList.updatedAt) || localList.updatedAt;
    changed = true;
  } else if (isRemoteWinning(localList.updatedAt, localList.id, remoteList.updatedAt, remoteList.id)) {
    localHadNewer = true;
  }

  // 2. Folders LWW (with soft-delete tombstones)
  if (!Array.isArray(localList.folders)) localList.folders = [];
  const remoteFolders = Array.isArray(remoteList.folders) ? remoteList.folders : [];

  for (const rawRemoteFolder of remoteFolders) {
    if (!rawRemoteFolder || !rawRemoteFolder.id) continue;
    const remoteFolder = cloneFolder(rawRemoteFolder);
    const localFolder = localList.folders.find(f => f.id === remoteFolder.id);
    if (!localFolder) {
      localList.folders.push(remoteFolder);
      changed = true;
    } else if (isRemoteWinning(remoteFolder.updatedAt, remoteFolder.id, localFolder.updatedAt, localFolder.id)) {
      localFolder.name = remoteFolder.name;
      localFolder.parentId = remoteFolder.parentId;
      localFolder.position = remoteFolder.position;
      localFolder.isCollapsed = remoteFolder.isCollapsed;
      localFolder.status = remoteFolder.status;
      localFolder.updatedAt = remoteFolder.updatedAt;
      changed = true;
    } else if (isRemoteWinning(localFolder.updatedAt, localFolder.id, remoteFolder.updatedAt, remoteFolder.id)) {
      localHadNewer = true;
    }
  }

  for (const localFolder of localList.folders) {
    if (!remoteFolders.some(f => f && f.id === localFolder.id)) {
      localHadNewer = true;
    }
  }

  // 3. Items LWW
  if (!Array.isArray(localList.items)) localList.items = [];
  const remoteItems = Array.isArray(remoteList.items) ? remoteList.items : [];

  for (const rawRemoteItem of remoteItems) {
    if (!rawRemoteItem || !rawRemoteItem.id) continue;
    const remoteItem = cloneItem(rawRemoteItem);
    const localItem = localList.items.find(i => i.id === remoteItem.id);
    if (!localItem) {
      localList.items.push(remoteItem);
      changed = true;
    } else if (isRemoteWinning(remoteItem.updatedAt, remoteItem.id, localItem.updatedAt, localItem.id)) {
      localItem.text = remoteItem.text;
      localItem.details = remoteItem.details;
      localItem.priority = remoteItem.priority;
      localItem.folderId = remoteItem.folderId;
      localItem.status = remoteItem.status;
      localItem.position = remoteItem.position;
      localItem.updatedAt = remoteItem.updatedAt;
      changed = true;
    } else if (isRemoteWinning(localItem.updatedAt, localItem.id, remoteItem.updatedAt, remoteItem.id)) {
      localHadNewer = true;
    }
  }

  for (const localItem of localList.items) {
    if (!remoteItems.some(i => i && i.id === localItem.id)) {
      localHadNewer = true;
    }
  }

  return { changed, localHadNewer };
}

class JsonSyncStore {
  constructor(dataDir) {
    this.dataDir = dataDir || process.env.DATA_DIR || path.join(__dirname, 'data');
    this.backupsDir = path.join(this.dataDir, 'backups');
    this.cache = new Map(); // roomId -> { roomId, authTokenHash, updatedAt, lists }
    this.ensureDirs();
  }

  ensureDirs() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.backupsDir, { recursive: true });
  }

  getRoomFilePath(safeRoomId) {
    return path.join(this.dataDir, `${safeRoomId}.json`);
  }

  getStoredRoomCount() {
    try {
      const files = fs.readdirSync(this.dataDir);
      return files.filter(f => f.endsWith('.json') && !f.includes('.tmp.')).length;
    } catch {
      return this.cache.size;
    }
  }

  loadRoom(roomId) {
    const safeId = sanitizeRoomId(roomId);
    if (!safeId) return null;

    if (this.cache.has(safeId)) {
      return this.cache.get(safeId);
    }

    const filePath = this.getRoomFilePath(safeId);
    if (fs.existsSync(filePath)) {
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw);
        const record = {
          roomId: safeId,
          authTokenHash: parsed.authTokenHash || null,
          updatedAt: Number(parsed.updatedAt) || 0,
          lists: Array.isArray(parsed.lists) ? parsed.lists.filter(l => l && l.id).map(cloneList) : []
        };
        this.cache.set(safeId, record);
        return record;
      } catch (err) {
        console.error(`[SyncStore] Failed to parse room file ${filePath}:`, err.message);
      }
    }

    const empty = {
      roomId: safeId,
      authTokenHash: null,
      updatedAt: 0,
      lists: []
    };
    this.cache.set(safeId, empty);
    return empty;
  }

  maybeWriteDailyBackup(safeId, existingFilePath) {
    try {
      if (!fs.existsSync(existingFilePath)) return;
      const dateStr = new Date().toISOString().slice(0, 10);
      const backupFile = path.join(this.backupsDir, `${safeId}_${dateStr}.json`);
      if (fs.existsSync(backupFile)) return;

      fs.copyFileSync(existingFilePath, backupFile);

      // Prune old daily backups for this room
      const prefix = `${safeId}_`;
      const allBackups = fs.readdirSync(this.backupsDir)
        .filter(f => f.startsWith(prefix) && f.endsWith('.json'))
        .sort();
      while (allBackups.length > MAX_DAILY_BACKUPS) {
        const oldest = allBackups.shift();
        try {
          fs.unlinkSync(path.join(this.backupsDir, oldest));
        } catch {}
      }
    } catch (err) {
      console.warn(`[SyncStore] Backup warning for ${safeId}:`, err.message);
    }
  }

  saveRoom(record) {
    this.ensureDirs();
    const filePath = this.getRoomFilePath(record.roomId);
    this.maybeWriteDailyBackup(record.roomId, filePath);

    const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}`;
    const payload = JSON.stringify({
      roomId: record.roomId,
      authTokenHash: record.authTokenHash,
      updatedAt: record.updatedAt,
      lists: record.lists
    }, null, 2);

    fs.writeFileSync(tmpPath, payload, 'utf8');
    fs.renameSync(tmpPath, filePath);
    this.cache.set(record.roomId, record);
  }

  verifyAuth(record, authToken) {
    if (record.authTokenHash) {
      if (!authToken || typeof authToken !== 'string') {
        return { ok: false, code: 'auth_failed', message: 'Missing room auth token' };
      }
      const incomingHash = hashAuthToken(authToken);
      if (!safeCompareHex(record.authTokenHash, incomingHash)) {
        return { ok: false, code: 'auth_failed', message: 'Room auth token does not match' };
      }
      return { ok: true };
    }

    // First authenticated access claims the room's authTokenHash
    if (authToken && typeof authToken === 'string' && authToken.trim()) {
      record.authTokenHash = hashAuthToken(authToken);
    }
    return { ok: true };
  }

  getRoomState(roomId, authToken) {
    const safeId = sanitizeRoomId(roomId);
    if (!safeId) {
      return { ok: false, code: 'invalid_room', message: 'Invalid roomId' };
    }
    const record = this.loadRoom(safeId);
    const auth = this.verifyAuth(record, authToken);
    if (!auth.ok) return auth;

    return {
      ok: true,
      lists: record.lists,
      updatedAt: record.updatedAt,
      listCount: record.lists.filter(l => l.status !== 'deleted').length
    };
  }

  mergeState(roomId, authToken, incomingLists) {
    const safeId = sanitizeRoomId(roomId);
    if (!safeId) {
      return { ok: false, code: 'invalid_room', message: 'Invalid roomId' };
    }
    if (!Array.isArray(incomingLists)) {
      return { ok: false, code: 'invalid_payload', message: 'lists must be an array' };
    }

    const record = this.loadRoom(safeId);
    const auth = this.verifyAuth(record, authToken);
    if (!auth.ok) return auth;

    let serverChanged = false;
    let serverHadNewerData = false;

    // Never persist untouched client sample lists
    const realIncoming = incomingLists.filter(l => l && l.id && !l.isSample);

    for (const rawRemoteList of realIncoming) {
      const remoteList = cloneList(rawRemoteList);
      const localList = record.lists.find(l => l.id === remoteList.id);
      if (!localList) {
        record.lists.push(remoteList);
        serverChanged = true;
      } else {
        const res = mergeSingleList(localList, remoteList);
        if (res.changed) serverChanged = true;
        if (res.localHadNewer) serverHadNewerData = true;
      }
    }

    for (const localList of record.lists) {
      if (!realIncoming.some(r => r.id === localList.id)) {
        serverHadNewerData = true;
      }
    }

    if (serverChanged || (record.lists.length === 0 && record.authTokenHash && !fs.existsSync(this.getRoomFilePath(safeId)))) {
      record.updatedAt = Date.now();
      this.saveRoom(record);
    }

    return {
      ok: true,
      changed: serverChanged,
      serverHadNewerData,
      lists: record.lists,
      updatedAt: record.updatedAt
    };
  }

  applyMutation(roomId, authToken, mutation) {
    const safeId = sanitizeRoomId(roomId);
    if (!safeId) {
      return { ok: false, code: 'invalid_room', message: 'Invalid roomId' };
    }
    if (!mutation || typeof mutation.type !== 'string') {
      return { ok: false, code: 'invalid_payload', message: 'Invalid mutation' };
    }

    const record = this.loadRoom(safeId);
    const auth = this.verifyAuth(record, authToken);
    if (!auth.ok) return auth;

    let changed = false;

    switch (mutation.type) {
      case 'list_upsert': {
        const remoteList = mutation.list;
        if (!remoteList || !remoteList.id || remoteList.isSample) break;
        const cloned = cloneList(remoteList);
        const localList = record.lists.find(l => l.id === cloned.id);
        if (!localList) {
          record.lists.push(cloned);
          changed = true;
        } else {
          const res = mergeSingleList(localList, cloned);
          changed = res.changed;
        }
        break;
      }

      case 'list_metadata': {
        const { listId, name, status, updatedAt } = mutation;
        const localList = record.lists.find(l => l.id === listId);
        if (localList && isRemoteWinning(updatedAt, listId, localList.updatedAt, localList.id)) {
          localList.name = name;
          localList.status = status === 'deleted' ? 'deleted' : 'active';
          localList.updatedAt = Number(updatedAt) || Date.now();
          changed = true;
        }
        break;
      }

      case 'list_reset': {
        const { listId, updatedAt, items } = mutation;
        const localList = record.lists.find(l => l.id === listId);
        if (localList && Array.isArray(items)) {
          for (const remoteItem of items) {
            if (!remoteItem || !remoteItem.id) continue;
            const localItem = localList.items.find(i => i.id === remoteItem.id);
            if (localItem && isRemoteWinning(remoteItem.updatedAt, remoteItem.id, localItem.updatedAt, localItem.id)) {
              localItem.status = remoteItem.status;
              localItem.updatedAt = Number(remoteItem.updatedAt) || Date.now();
              changed = true;
            }
          }
          if ((Number(updatedAt) || 0) > localList.updatedAt) {
            localList.updatedAt = Number(updatedAt);
            changed = true;
          }
        }
        break;
      }

      case 'folder_upsert': {
        const { listId, folder: rawFolder } = mutation;
        if (!rawFolder || !rawFolder.id) break;
        const localList = record.lists.find(l => l.id === listId);
        if (!localList) break;
        if (!Array.isArray(localList.folders)) localList.folders = [];

        const remoteFolder = cloneFolder(rawFolder);
        const localFolder = localList.folders.find(f => f.id === remoteFolder.id);
        if (!localFolder) {
          localList.folders.push(remoteFolder);
          if (remoteFolder.updatedAt > localList.updatedAt) {
            localList.updatedAt = remoteFolder.updatedAt;
          }
          changed = true;
        } else if (isRemoteWinning(remoteFolder.updatedAt, remoteFolder.id, localFolder.updatedAt, localFolder.id)) {
          localFolder.name = remoteFolder.name;
          localFolder.parentId = remoteFolder.parentId;
          localFolder.position = remoteFolder.position;
          localFolder.isCollapsed = remoteFolder.isCollapsed;
          localFolder.status = remoteFolder.status;
          localFolder.updatedAt = remoteFolder.updatedAt;
          if (remoteFolder.updatedAt > localList.updatedAt) {
            localList.updatedAt = remoteFolder.updatedAt;
          }
          changed = true;
        }
        break;
      }

      case 'folder_delete': {
        const { listId, folderId, fallbackParentId, deleteItems, updatedAt } = mutation;
        const localList = record.lists.find(l => l.id === listId);
        if (!localList) break;
        if (!Array.isArray(localList.folders)) localList.folders = [];

        const ts = Number(updatedAt) || Date.now();
        const existingFolder = localList.folders.find(f => f.id === folderId);
        const resolvedParentId = fallbackParentId !== undefined
          ? (fallbackParentId || null)
          : (existingFolder ? (existingFolder.parentId || null) : null);

        // Reparent direct child folders
        for (const f of localList.folders) {
          if (f.parentId === folderId && f.status !== 'deleted') {
            if (isRemoteWinning(ts, f.id, f.updatedAt, f.id)) {
              f.parentId = resolvedParentId;
              f.updatedAt = ts;
              changed = true;
            }
          }
        }

        // Tombstone the deleted folder instead of removing it so offline devices can't resurrect it
        if (!existingFolder) {
          localList.folders.push({
            id: folderId,
            name: '',
            parentId: resolvedParentId,
            position: 0,
            isCollapsed: false,
            status: 'deleted',
            createdAt: ts,
            updatedAt: ts
          });
          changed = true;
        } else if (isRemoteWinning(ts, folderId, existingFolder.updatedAt, existingFolder.id) || existingFolder.status !== 'deleted') {
          if (ts >= existingFolder.updatedAt) {
            existingFolder.status = 'deleted';
            existingFolder.updatedAt = ts;
            changed = true;
          }
        }

        // Update items in that folder
        if (Array.isArray(localList.items)) {
          for (const item of localList.items) {
            if (item.folderId === folderId && ts >= (item.updatedAt || 0)) {
              if (deleteItems) {
                item.status = 'deleted';
              } else {
                item.folderId = resolvedParentId;
              }
              item.updatedAt = ts;
              changed = true;
            }
          }
        }

        if (ts > localList.updatedAt) {
          localList.updatedAt = ts;
          changed = true;
        }
        break;
      }

      case 'item_upsert': {
        const { listId, item: rawItem } = mutation;
        if (!rawItem || !rawItem.id) break;
        const localList = record.lists.find(l => l.id === listId);
        if (!localList) break;
        if (!Array.isArray(localList.items)) localList.items = [];

        const remoteItem = cloneItem(rawItem);
        const localItem = localList.items.find(i => i.id === remoteItem.id);
        if (!localItem) {
          localList.items.push(remoteItem);
          if (remoteItem.updatedAt > localList.updatedAt) {
            localList.updatedAt = remoteItem.updatedAt;
          }
          changed = true;
        } else if (isRemoteWinning(remoteItem.updatedAt, remoteItem.id, localItem.updatedAt, localItem.id)) {
          localItem.text = remoteItem.text;
          localItem.details = remoteItem.details;
          localItem.priority = remoteItem.priority;
          localItem.folderId = remoteItem.folderId;
          localItem.status = remoteItem.status;
          localItem.position = remoteItem.position;
          localItem.updatedAt = remoteItem.updatedAt;
          if (remoteItem.updatedAt > localList.updatedAt) {
            localList.updatedAt = remoteItem.updatedAt;
          }
          changed = true;
        }
        break;
      }
    }

    if (changed) {
      record.updatedAt = Date.now();
      this.saveRoom(record);
    }

    return {
      ok: true,
      changed,
      updatedAt: record.updatedAt
    };
  }
}

module.exports = {
  JsonSyncStore,
  sanitizeRoomId,
  normalizePriority,
  isRemoteWinning
};
