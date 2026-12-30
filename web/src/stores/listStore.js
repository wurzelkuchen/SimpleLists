import { defineStore } from 'pinia';
import { generateUUID, deriveRoomCredentials } from '../services/crypto.js';
import {
  dbGetAllLists,
  dbSaveList,
  dbSaveAllLists,
  dbDeleteList,
  dbGetConfig,
  dbSetConfig,
  dbRemoveConfig
} from '../services/db.js';
import { syncEngine } from '../services/webrtc.js';
import { serverSync, normalizeServerUrl } from '../services/serverSync.js';
import { encodePairingPayload } from '../services/pairing.js';
import { syncLogger } from '../services/logger.js';
import { CONFIG } from '../config.js';
import { parseImportLines } from '../services/importUtils.js';

export function normalizePriority(value) {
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

export function sortItemList(items, sortMode) {
  const sorted = [...items];
  switch (sortMode) {
    case 'custom':
      sorted.sort((a, b) => (a.position || 0) - (b.position || 0));
      break;
    case 'priority-desc':
      sorted.sort((a, b) => {
        const prioA = normalizePriority(a.priority);
        const prioB = normalizePriority(b.priority);
        const hasA = prioA !== null;
        const hasB = prioB !== null;
        if (hasA && hasB) {
          if (prioA !== prioB) return prioB - prioA;
          return (a.position || 0) - (b.position || 0);
        }
        if (hasA !== hasB) return hasA ? -1 : 1;
        return (a.position || 0) - (b.position || 0);
      });
      break;
    case 'priority-asc':
      sorted.sort((a, b) => {
        const prioA = normalizePriority(a.priority);
        const prioB = normalizePriority(b.priority);
        const hasA = prioA !== null;
        const hasB = prioB !== null;
        if (hasA && hasB) {
          if (prioA !== prioB) return prioA - prioB;
          return (a.position || 0) - (b.position || 0);
        }
        if (hasA !== hasB) return hasA ? -1 : 1;
        return (a.position || 0) - (b.position || 0);
      });
      break;
    case 'text-asc':
      sorted.sort((a, b) => a.text.localeCompare(b.text, undefined, { sensitivity: 'base' }));
      break;
    case 'text-desc':
      sorted.sort((a, b) => b.text.localeCompare(a.text, undefined, { sensitivity: 'base' }));
      break;
    case 'status': {
      const statusOrder = { open: 1, completed: 2, deleted: 3 };
      sorted.sort((a, b) => (statusOrder[a.status] || 99) - (statusOrder[b.status] || 99));
      break;
    }
    case 'created-desc':
      sorted.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      break;
    case 'created-asc':
      sorted.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      break;
  }
  return sorted;
}

export const useListStore = defineStore('lists', {
  state: () => ({
    isLoaded: false,
    lists: [],
    activeListId: null,
    isSyncing: false,
    
    // Setup & Configuration
    sharedPhrase: '',
    roomCredentials: null,
    signalingUrl: CONFIG.DEFAULT_SIGNALING_URL,
    serverUrl: '',
    p2pEnabled: true,
    usePublicRelay: true,
    lastServerSyncAt: null,
    pendingServerChanges: 0,
    
    // UI States
    isSidebarOpen: false,
    isSetupModalOpen: false,
    isImportModalOpen: false,
    isSettingsModalOpen: false,
    sortMode: 'custom', // 'custom' | 'priority-desc' | 'priority-asc' | 'text-asc' | 'text-desc' | 'status' | 'created-desc' | 'created-asc'
    showDeleted: false,
    searchQuery: '',
    activeTargetFolderId: null,
    
    // P2P Sync status
    syncState: {
      status: 'disconnected',
      peerCount: 0,
      connectedPeers: [],
      myPeerId: '',
      roomId: ''
    },

    // Persistent Server Sync status
    serverState: {
      configured: false,
      serverUrl: '',
      status: 'unconfigured', // 'unconfigured' | 'connecting' | 'connected' | 'unreachable' | 'auth_error'
      error: null,
      serverVersion: null,
      serverListCount: null,
      lastSyncAt: null,
      clockDriftMs: 0,
      mixedContentWarning: false
    }
  }),

  getters: {
    activeLists: (state) => {
      return state.lists.filter(l => l.status === 'active');
    },

    activeList: (state) => {
      if (!state.activeListId) {
        const firstActive = state.lists.find(l => l.status === 'active');
        return firstActive || null;
      }
      return state.lists.find(l => l.id === state.activeListId) || null;
    },

    activeListFolders: (state) => {
      const list = state.lists.find(l => l.id === state.activeListId);
      if (!list || !Array.isArray(list.folders)) return [];
      return list.folders
        .filter(f => f.status !== 'deleted')
        .sort((a, b) => (a.position || 0) - (b.position || 0));
    },

    activeListFoldersWithHierarchy: (state) => {
      const list = state.lists.find(l => l.id === state.activeListId);
      if (!list || !Array.isArray(list.folders) || list.folders.length === 0) return [];

      const activeFolders = list.folders.filter(f => f.status !== 'deleted');
      if (activeFolders.length === 0) return [];

      const folderMap = new Map();
      for (const f of activeFolders) {
        folderMap.set(f.id, { ...f, parentId: f.parentId || null, children: [] });
      }

      const roots = [];
      for (const f of folderMap.values()) {
        if (f.parentId && folderMap.has(f.parentId)) {
          folderMap.get(f.parentId).children.push(f);
        } else {
          roots.push(f);
        }
      }

      const sortNodes = (nodes) => {
        nodes.sort((a, b) => (a.position || 0) - (b.position || 0));
        for (const n of nodes) {
          if (n.children.length > 0) sortNodes(n.children);
        }
      };
      sortNodes(roots);

      const result = [];
      const traverse = (node, depth, pathParts) => {
        const currentPath = [...pathParts, node.name];
        result.push({
          ...node,
          depth,
          path: currentPath.join(' / '),
          hasChildren: node.children.length > 0
        });
        for (const child of node.children) {
          traverse(child, depth + 1, currentPath);
        }
      };

      for (const root of roots) {
        traverse(root, 0, []);
      }

      return result;
    },

    activeListFoldersTree: (state) => {
      const list = state.lists.find(l => l.id === state.activeListId);
      if (!list || !Array.isArray(list.folders)) return [];

      let filtered = list.items.filter(item => {
        if (!state.showDeleted && item.status === 'deleted') {
          return false;
        }
        if (state.searchQuery.trim()) {
          const q = state.searchQuery.trim().toLowerCase();
          const matchText = item.text && item.text.toLowerCase().includes(q);
          const matchDetails = item.details && item.details.toLowerCase().includes(q);
          return matchText || matchDetails;
        }
        return true;
      });

      const folderMap = new Map();
      for (const f of list.folders) {
        if (f.status === 'deleted') continue;
        folderMap.set(f.id, {
          ...f,
          parentId: f.parentId || null,
          items: sortItemList(filtered.filter(i => i.folderId === f.id), state.sortMode),
          children: []
        });
      }

      const roots = [];
      for (const f of folderMap.values()) {
        if (f.parentId && folderMap.has(f.parentId)) {
          folderMap.get(f.parentId).children.push(f);
        } else {
          roots.push(f);
        }
      }

      const sortTree = (nodes) => {
        nodes.sort((a, b) => (a.position || 0) - (b.position || 0));
        for (const n of nodes) {
          if (n.children.length > 0) sortTree(n.children);
        }
      };
      sortTree(roots);

      return roots;
    },

    unassignedItems: (state) => {
      const list = state.lists.find(l => l.id === state.activeListId);
      if (!list || !Array.isArray(list.items)) return [];

      const knownFolderIds = new Set((list.folders || []).filter(f => f.status !== 'deleted').map(f => f.id));
      let filtered = list.items.filter(item => {
        if (!state.showDeleted && item.status === 'deleted') {
          return false;
        }
        if (item.folderId && knownFolderIds.has(item.folderId)) {
          return false;
        }
        if (state.searchQuery.trim()) {
          const q = state.searchQuery.trim().toLowerCase();
          const matchText = item.text && item.text.toLowerCase().includes(q);
          const matchDetails = item.details && item.details.toLowerCase().includes(q);
          return matchText || matchDetails;
        }
        return true;
      });

      return sortItemList(filtered, state.sortMode);
    },

    activeListItems: (state) => {
      const list = state.lists.find(l => l.id === state.activeListId);
      if (!list || !list.items) return [];
      return list.items;
    },

    groupedItems: (state) => {
      const list = state.lists.find(l => l.id === state.activeListId);
      if (!list || !Array.isArray(list.items)) return [];

      let filtered = list.items.filter(item => {
        if (!state.showDeleted && item.status === 'deleted') {
          return false;
        }
        if (state.searchQuery.trim()) {
          const q = state.searchQuery.trim().toLowerCase();
          const matchText = item.text && item.text.toLowerCase().includes(q);
          const matchDetails = item.details && item.details.toLowerCase().includes(q);
          return matchText || matchDetails;
        }
        return true;
      });

      const folders = Array.isArray(list.folders)
        ? list.folders.filter(f => f.status !== 'deleted').sort((a, b) => (a.position || 0) - (b.position || 0))
        : [];

      if (folders.length === 0) {
        return [
          {
            folder: null,
            items: sortItemList(filtered, state.sortMode)
          }
        ];
      }

      const groups = folders.map(f => ({
        folder: f,
        items: sortItemList(filtered.filter(i => i.folderId === f.id), state.sortMode)
      }));

      const knownFolderIds = new Set(folders.map(f => f.id));
      const unassigned = filtered.filter(i => !i.folderId || !knownFolderIds.has(i.folderId));
      if (unassigned.length > 0) {
        groups.unshift({
          folder: null,
          items: sortItemList(unassigned, state.sortMode)
        });
      }

      return groups;
    },

    sortedItems: (state) => {
      const list = state.lists.find(l => l.id === state.activeListId);
      if (!list || !Array.isArray(list.items)) return [];

      let filtered = list.items.filter(item => {
        if (!state.showDeleted && item.status === 'deleted') {
          return false;
        }
        if (state.searchQuery.trim()) {
          const q = state.searchQuery.trim().toLowerCase();
          const matchText = item.text && item.text.toLowerCase().includes(q);
          const matchDetails = item.details && item.details.toLowerCase().includes(q);
          return matchText || matchDetails;
        }
        return true;
      });

      return sortItemList(filtered, state.sortMode);
    },

    maskedPhrase: (state) => {
      if (!state.sharedPhrase) return '';
      if (state.sharedPhrase.length <= 4) return '••••';
      return state.sharedPhrase.substring(0, 2) + '••••••••' + state.sharedPhrase.substring(state.sharedPhrase.length - 2);
    }
  },

  actions: {
    async initApp() {
      // 1. Listen for WebRTC P2P & Persistent Server Sync events
      syncEngine.onStatusChange((info) => {
        this.syncState = info;
      });

      syncEngine.onMessage((msg, fromPeerId) => {
        this.handlePeerMessage(msg, fromPeerId);
      });

      serverSync.onStatusChange((info) => {
        this.serverState = info;
        if (info.lastSyncAt && (!this.lastServerSyncAt || info.lastSyncAt > this.lastServerSyncAt)) {
          this.lastServerSyncAt = info.lastSyncAt;
        }
      });

      serverSync.onMessage((msg) => {
        this.handleServerMessage(msg);
      });

      // 2. Load stored configuration
      const storedPhrase = await dbGetConfig('sharedPhrase');
      const storedSignalingUrl = await dbGetConfig('signalingUrl');
      const storedServerUrl = await dbGetConfig('serverUrl');
      const storedP2pEnabled = await dbGetConfig('p2pEnabled');
      const storedUsePublicRelay = await dbGetConfig('usePublicRelay');
      const storedLastServerSyncAt = await dbGetConfig('lastServerSyncAt');
      const storedPendingServerChanges = await dbGetConfig('pendingServerChanges');
      const storedActiveListId = await dbGetConfig('activeListId');
      const storedSortMode = await dbGetConfig('sortMode');

      if (storedSignalingUrl) {
        this.signalingUrl = storedSignalingUrl;
      }

      if (typeof storedServerUrl === 'string') {
        this.serverUrl = normalizeServerUrl(storedServerUrl);
      } else if (storedSignalingUrl && storedSignalingUrl !== 'public' && !storedSignalingUrl.includes('ntfy.sh')) {
        // Seamless migration from legacy custom signalingUrl -> unified serverUrl
        this.serverUrl = normalizeServerUrl(storedSignalingUrl);
        await dbSetConfig('serverUrl', this.serverUrl);
      }

      if (typeof storedP2pEnabled === 'boolean') {
        this.p2pEnabled = storedP2pEnabled;
      }
      if (typeof storedUsePublicRelay === 'boolean') {
        this.usePublicRelay = storedUsePublicRelay;
      }
      if (typeof storedLastServerSyncAt === 'number') {
        this.lastServerSyncAt = storedLastServerSyncAt;
        serverSync.setLastSyncAt(storedLastServerSyncAt);
      }
      if (typeof storedPendingServerChanges === 'number') {
        this.pendingServerChanges = storedPendingServerChanges;
      }
      if (storedSortMode) {
        this.sortMode = storedSortMode;
      }

      // 3. Load all lists from IndexedDB
      const loadedLists = await dbGetAllLists();
      this.lists = loadedLists;

      // 4. If no lists exist, create default welcome list
      if (this.lists.length === 0) {
        const welcomeList = this.createInitialWelcomeList();
        this.lists.push(welcomeList);
        await dbSaveList(welcomeList);
      }

      // Set active list
      if (storedActiveListId && this.lists.some(l => l.id === storedActiveListId && l.status === 'active')) {
        this.activeListId = storedActiveListId;
      } else {
        const firstActive = this.lists.find(l => l.status === 'active');
        this.activeListId = firstActive ? firstActive.id : this.lists[0]?.id;
      }

      // 5. Check if shared phrase is configured
      if (storedPhrase) {
        this.sharedPhrase = storedPhrase;
        await this.startSyncWithPhrase(storedPhrase);
      } else {
        this.isSetupModalOpen = true;
      }

      this.isLoaded = true;
    },

    createInitialWelcomeList() {
      const now = Date.now();
      return {
        id: generateUUID(),
        name: 'My Tasks',
        status: 'active',
        isSample: true,
        createdAt: now,
        updatedAt: now,
        folders: [],
        items: [
          {
            id: generateUUID(),
            text: 'Swipe right to complete this item ➡️',
            details: '',
            priority: null,
            status: 'open',
            position: 1,
            createdAt: now,
            updatedAt: now
          },
          {
            id: generateUUID(),
            text: 'Swipe right again to soft-delete 🗑️',
            details: '',
            priority: null,
            status: 'open',
            position: 2,
            createdAt: now + 1,
            updatedAt: now + 1
          },
          {
            id: generateUUID(),
            text: 'Swipe left to revert status ⬅️',
            details: '',
            priority: null,
            status: 'completed',
            position: 3,
            createdAt: now + 2,
            updatedAt: now + 2
          },
          {
            id: generateUUID(),
            text: 'Sync across devices with the same shared phrase ⚡',
            details: '',
            priority: null,
            status: 'open',
            position: 4,
            createdAt: now + 3,
            updatedAt: now + 3
          }
        ]
      };
    },

    async configurePhrase(phrase) {
      const trimmed = (phrase || '').trim();
      if (!trimmed) return false;

      this.sharedPhrase = trimmed;
      await dbSetConfig('sharedPhrase', trimmed);
      await this.startSyncWithPhrase(trimmed);
      this.isSetupModalOpen = false;
      return true;
    },

    async resetPhrase() {
      syncEngine.disconnect();
      serverSync.disconnect();
      this.sharedPhrase = '';
      this.roomCredentials = null;
      this.pendingServerChanges = 0;
      await dbRemoveConfig('sharedPhrase');
      await dbSetConfig('pendingServerChanges', 0);
      this.isSetupModalOpen = true;
      this.isSettingsModalOpen = false;
    },

    async updateSignalingUrl(newUrl) {
      const trimmed = (newUrl || '').trim();
      if (!trimmed) return;
      if (trimmed === 'public') {
        await this.updateSyncSettings({
          serverUrl: this.serverUrl,
          p2pEnabled: true,
          usePublicRelay: true
        });
      } else {
        await this.updateSyncSettings({
          serverUrl: trimmed,
          p2pEnabled: this.p2pEnabled,
          usePublicRelay: this.usePublicRelay
        });
      }
    },

    async updateSyncSettings({ serverUrl, p2pEnabled, usePublicRelay }) {
      const normalized = serverUrl !== undefined ? normalizeServerUrl(serverUrl) : this.serverUrl;
      this.serverUrl = normalized;
      if (typeof p2pEnabled === 'boolean') this.p2pEnabled = p2pEnabled;
      if (typeof usePublicRelay === 'boolean') this.usePublicRelay = usePublicRelay;

      // Keep legacy signalingUrl field aligned for diagnostics
      this.signalingUrl = this.usePublicRelay ? 'public' : (this.serverUrl || 'public');

      await dbSetConfig('serverUrl', this.serverUrl);
      await dbSetConfig('p2pEnabled', this.p2pEnabled);
      await dbSetConfig('usePublicRelay', this.usePublicRelay);
      await dbSetConfig('signalingUrl', this.signalingUrl);

      if (this.roomCredentials) {
        this.startSyncServices();
      } else {
        serverSync.disconnect();
        syncEngine.disconnect();
      }
    },

    async applyPairingConfig({ phrase, serverUrl, p2pEnabled, usePublicRelay }) {
      const trimmedPhrase = (phrase || '').trim();
      if (trimmedPhrase) {
        this.sharedPhrase = trimmedPhrase;
        await dbSetConfig('sharedPhrase', trimmedPhrase);
      }

      const normalized = normalizeServerUrl(serverUrl || '');
      this.serverUrl = normalized;
      if (typeof p2pEnabled === 'boolean') this.p2pEnabled = p2pEnabled;
      if (typeof usePublicRelay === 'boolean') this.usePublicRelay = usePublicRelay;
      this.signalingUrl = this.usePublicRelay ? 'public' : (this.serverUrl || 'public');

      await dbSetConfig('serverUrl', this.serverUrl);
      await dbSetConfig('p2pEnabled', this.p2pEnabled);
      await dbSetConfig('usePublicRelay', this.usePublicRelay);
      await dbSetConfig('signalingUrl', this.signalingUrl);

      if (this.sharedPhrase) {
        await this.startSyncWithPhrase(this.sharedPhrase);
        this.isSetupModalOpen = false;
      }
      return true;
    },

    getPairingCode() {
      return encodePairingPayload({
        phrase: this.sharedPhrase,
        serverUrl: this.serverUrl,
        p2pEnabled: this.p2pEnabled,
        usePublicRelay: this.usePublicRelay
      });
    },

    async startSyncWithPhrase(phrase) {
      try {
        const credentials = await deriveRoomCredentials(phrase);
        this.roomCredentials = credentials;
        this.startSyncServices();
      } catch (err) {
        console.error('Failed to derive credentials and connect:', err);
      }
    },

    startSyncServices() {
      if (!this.roomCredentials) return;

      // 1. Persistent Sync Server (if a URL is configured — completely network-agnostic)
      if (this.serverUrl) {
        serverSync.connect({
          serverUrl: this.serverUrl,
          roomId: this.roomCredentials.roomId,
          authToken: this.roomCredentials.roomAuthToken,
          peerId: syncEngine.myPeerId
        });
      } else {
        serverSync.disconnect();
      }

      // 2. P2P WebRTC Mesh (runs in parallel when enabled)
      syncEngine.disconnect();
      if (this.p2pEnabled) {
        if (this.usePublicRelay) {
          syncEngine.connect(this.roomCredentials.roomId, 'public');
        } else if (this.serverUrl) {
          syncEngine.connect(this.roomCredentials.roomId, this.serverUrl);
        }
      }
    },

    clearSampleFlag(list) {
      if (list && list.isSample) {
        delete list.isSample;
      }
    },

    getSyncableLists() {
      return this.lists.filter(l => !l.isSample);
    },

    setActiveList(listId) {
      this.activeListId = listId;
      this.isSidebarOpen = false;
      dbSetConfig('activeListId', listId).catch(() => {});
    },

    setSortMode(mode) {
      this.sortMode = mode;
      dbSetConfig('sortMode', mode).catch(() => {});
    },

    toggleShowDeleted() {
      this.showDeleted = !this.showDeleted;
    },

    // --- List Operations ---

    async createList(name) {
      const trimmed = (name || '').trim() || 'Untitled List';
      const now = Date.now();
      const newList = {
        id: generateUUID(),
        name: trimmed,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        folders: [],
        items: []
      };

      this.lists.push(newList);
      this.activeListId = newList.id;
      this.isSidebarOpen = false;

      await dbSaveList(newList);
      this.broadcastMutation({
        type: 'list_upsert',
        list: newList
      });

      return newList;
    },

    async renameList(listId, newName) {
      const trimmed = (newName || '').trim();
      if (!trimmed) return;

      const list = this.lists.find(l => l.id === listId);
      if (!list) return;

      this.clearSampleFlag(list);
      list.name = trimmed;
      list.updatedAt = Date.now();

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'list_metadata',
        listId: list.id,
        name: list.name,
        status: list.status,
        updatedAt: list.updatedAt
      });
    },

    async deleteList(listId) {
      const list = this.lists.find(l => l.id === listId);
      if (!list) return;

      const now = Date.now();
      this.clearSampleFlag(list);
      list.status = 'deleted';
      list.updatedAt = now;

      // Select another active list if the deleted one was active
      if (this.activeListId === listId) {
        const nextActive = this.lists.find(l => l.id !== listId && l.status === 'active');
        this.activeListId = nextActive ? nextActive.id : null;
      }

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'list_metadata',
        listId: list.id,
        name: list.name,
        status: list.status,
        updatedAt: list.updatedAt
      });
    },

    async duplicateList(listId) {
      const source = this.lists.find(l => l.id === listId);
      if (!source) return;

      const now = Date.now();
      const folderMap = new Map();
      const copiedFolders = (source.folders || [])
        .filter(f => f.status !== 'deleted')
        .map((f, idx) => {
          const newFolderId = generateUUID();
          folderMap.set(f.id, newFolderId);
          return {
            id: newFolderId,
            name: f.name,
            originalParentId: f.parentId || null,
            position: f.position || (idx + 1),
            isCollapsed: !!f.isCollapsed,
            status: 'active',
            createdAt: now + idx,
            updatedAt: now + idx
          };
        });

      for (const f of copiedFolders) {
        f.parentId = f.originalParentId && folderMap.has(f.originalParentId)
          ? folderMap.get(f.originalParentId)
          : null;
        delete f.originalParentId;
      }

      // Copy only active (non-deleted) items, generate completely new UUIDs, set to 'open'
      const activeItems = (source.items || []).filter(item => item.status !== 'deleted');
      const copiedItems = activeItems.map((item, idx) => ({
        id: generateUUID(),
        text: item.text,
        details: item.details || '',
        priority: normalizePriority(item.priority),
        folderId: item.folderId && folderMap.has(item.folderId) ? folderMap.get(item.folderId) : null,
        status: 'open',
        position: idx + 1,
        createdAt: now + idx,
        updatedAt: now + idx
      }));

      const duplicatedList = {
        id: generateUUID(),
        name: `${source.name} (Copy)`,
        status: 'active',
        createdAt: now,
        updatedAt: now,
        folders: copiedFolders,
        items: copiedItems
      };

      this.lists.push(duplicatedList);
      this.activeListId = duplicatedList.id;
      this.isSidebarOpen = false;

      await dbSaveList(duplicatedList);
      this.broadcastMutation({
        type: 'list_upsert',
        list: duplicatedList
      });

      return duplicatedList;
    },

    async resetList(listId) {
      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.items)) return;

      const now = Date.now();
      let changed = false;

      for (const item of list.items) {
        if (item.status !== 'deleted' && item.status !== 'open') {
          item.status = 'open';
          item.updatedAt = now;
          changed = true;
        }
      }

      if (changed) {
        this.clearSampleFlag(list);
        list.updatedAt = now;
        await dbSaveList(list);
        this.broadcastMutation({
          type: 'list_reset',
          listId: list.id,
          updatedAt: list.updatedAt,
          items: list.items
        });
      }
    },

    // --- Folder / Section Operations ---

    setActiveTargetFolder(folderId) {
      this.activeTargetFolderId = folderId || null;
    },

    getFolderDescendantIds(listId, folderId) {
      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.folders)) return new Set();

      const descendants = new Set();
      const queue = [folderId];

      while (queue.length > 0) {
        const currentId = queue.shift();
        for (const f of list.folders) {
          if (f.status !== 'deleted' && f.parentId === currentId && !descendants.has(f.id)) {
            descendants.add(f.id);
            queue.push(f.id);
          }
        }
      }
      return descendants;
    },

    async createFolder(listId, name, parentId = null) {
      const trimmed = (name || '').trim();
      if (!trimmed) return null;

      const list = this.lists.find(l => l.id === listId);
      if (!list) return null;

      if (!Array.isArray(list.folders)) {
        list.folders = [];
      }

      const now = Date.now();
      this.clearSampleFlag(list);
      const targetParentId = parentId || null;
      const siblings = list.folders.filter(f => f.status !== 'deleted' && (f.parentId || null) === targetParentId);
      const maxPosition = siblings.reduce((max, f) => Math.max(max, f.position || 0), 0);

      const newFolder = {
        id: generateUUID(),
        name: trimmed,
        parentId: targetParentId,
        position: maxPosition + 1,
        isCollapsed: false,
        status: 'active',
        createdAt: now,
        updatedAt: now
      };

      list.folders.push(newFolder);
      list.updatedAt = now;

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'folder_upsert',
        listId: list.id,
        folder: newFolder
      });

      return newFolder;
    },

    async renameFolder(listId, folderId, newName) {
      const trimmed = (newName || '').trim();
      if (!trimmed) return;

      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.folders)) return;

      const folder = list.folders.find(f => f.id === folderId && f.status !== 'deleted');
      if (!folder) return;

      this.clearSampleFlag(list);
      folder.name = trimmed;
      folder.updatedAt = Date.now();
      list.updatedAt = folder.updatedAt;

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'folder_upsert',
        listId: list.id,
        folder
      });
    },

    async moveFolderParent(listId, folderId, newParentId = null) {
      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.folders)) return false;

      const folder = list.folders.find(f => f.id === folderId && f.status !== 'deleted');
      if (!folder) return false;

      const targetParentId = newParentId || null;

      // Cannot move into itself
      if (targetParentId === folderId) return false;

      // Cannot move into any of its own descendants (would create cycle)
      if (targetParentId !== null) {
        const descendants = this.getFolderDescendantIds(listId, folderId);
        if (descendants.has(targetParentId)) {
          console.warn('Cannot move folder into its own descendant');
          return false;
        }
        const parentExists = list.folders.some(f => f.id === targetParentId && f.status !== 'deleted');
        if (!parentExists) return false;
      }

      if ((folder.parentId || null) === targetParentId) return true;

      const now = Date.now();
      this.clearSampleFlag(list);
      const siblings = list.folders.filter(f => f.id !== folderId && f.status !== 'deleted' && (f.parentId || null) === targetParentId);
      const maxPosition = siblings.reduce((max, f) => Math.max(max, f.position || 0), 0);

      folder.parentId = targetParentId;
      folder.position = maxPosition + 1;
      folder.updatedAt = now;
      list.updatedAt = now;

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'folder_upsert',
        listId: list.id,
        folder
      });

      return true;
    },

    async toggleFolderCollapse(listId, folderId) {
      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.folders)) return;

      const folder = list.folders.find(f => f.id === folderId);
      if (!folder) return;

      folder.isCollapsed = !folder.isCollapsed;
      await dbSaveList(list);
    },

    async deleteFolder(listId, folderId, deleteItems = false) {
      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.folders)) return;

      const now = Date.now();
      const folderToDelete = list.folders.find(f => f.id === folderId && f.status !== 'deleted');
      if (!folderToDelete) return;

      this.clearSampleFlag(list);
      const fallbackParentId = folderToDelete.parentId || null;

      // 1. Reparent direct active child subfolders to fallbackParentId
      for (const f of list.folders) {
        if (f.status !== 'deleted' && f.parentId === folderId) {
          f.parentId = fallbackParentId;
          f.updatedAt = now;
        }
      }

      // 2. Soft-delete (tombstone) the folder so offline peers/server cannot resurrect it
      folderToDelete.status = 'deleted';
      folderToDelete.updatedAt = now;

      if (this.activeTargetFolderId === folderId) {
        this.activeTargetFolderId = fallbackParentId;
      }

      // 3. Handle items: move to parent folder or delete
      if (Array.isArray(list.items)) {
        for (const item of list.items) {
          if (item.folderId === folderId) {
            if (deleteItems) {
              item.status = 'deleted';
            } else {
              item.folderId = fallbackParentId;
            }
            item.updatedAt = now;
          }
        }
      }

      list.updatedAt = now;
      await dbSaveList(list);

      this.broadcastMutation({
        type: 'folder_delete',
        listId: list.id,
        folderId,
        fallbackParentId,
        deleteItems,
        updatedAt: now
      });
    },

    async moveFolderPosition(listId, folderId, direction) {
      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.folders)) return;

      const currentFolder = list.folders.find(f => f.id === folderId && f.status !== 'deleted');
      if (!currentFolder) return;

      const parentId = currentFolder.parentId || null;
      const siblings = list.folders
        .filter(f => f.status !== 'deleted' && (f.parentId || null) === parentId)
        .sort((a, b) => (a.position || 0) - (b.position || 0));

      const currentIndex = siblings.findIndex(f => f.id === folderId);
      if (currentIndex === -1) return;

      const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
      if (targetIndex < 0 || targetIndex >= siblings.length) return;

      const targetFolder = siblings[targetIndex];
      const now = Date.now();

      const tempPos = currentFolder.position;
      currentFolder.position = targetFolder.position;
      targetFolder.position = tempPos;

      currentFolder.updatedAt = now;
      targetFolder.updatedAt = now + 1;
      list.updatedAt = now + 1;

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'folder_upsert',
        listId: list.id,
        folder: currentFolder
      });
      this.broadcastMutation({
        type: 'folder_upsert',
        listId: list.id,
        folder: targetFolder
      });
    },

    // --- Item Operations ---

    async addItem(listId, text, folderId = null) {
      const trimmed = (text || '').trim();
      if (!trimmed) return null;

      const list = this.lists.find(l => l.id === listId);
      if (!list) return null;

      if (!Array.isArray(list.items)) {
        list.items = [];
      }

      const now = Date.now();
      const maxPosition = list.items.reduce((max, i) => Math.max(max, i.position || 0), 0);
      const targetFolderId = folderId !== null ? folderId : this.activeTargetFolderId;

      const newItem = {
        id: generateUUID(),
        text: trimmed,
        details: '',
        priority: null,
        folderId: targetFolderId || null,
        status: 'open',
        position: maxPosition + 1,
        createdAt: now,
        updatedAt: now
      };

      this.clearSampleFlag(list);
      list.items.push(newItem);
      list.updatedAt = now;

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'item_upsert',
        listId: list.id,
        item: newItem
      });

      return newItem;
    },

    async importItems(listId, textBlob, folderId = null) {
      if (!textBlob) return;
      const lines = parseImportLines(textBlob);

      if (lines.length === 0) return;

      const list = this.lists.find(l => l.id === listId);
      if (!list) return;

      if (!Array.isArray(list.items)) {
        list.items = [];
      }

      const now = Date.now();
      let currentPosition = list.items.reduce((max, i) => Math.max(max, i.position || 0), 0);
      const targetFolderId = folderId !== null ? folderId : this.activeTargetFolderId;

      const newItems = [];
      lines.forEach((line, idx) => {
        currentPosition++;
        const item = {
          id: generateUUID(),
          text: line,
          details: '',
          priority: null,
          folderId: targetFolderId || null,
          status: 'open',
          position: currentPosition,
          createdAt: now + idx,
          updatedAt: now + idx
        };
        list.items.push(item);
        newItems.push(item);
      });

      this.clearSampleFlag(list);
      list.updatedAt = now + lines.length;
      await dbSaveList(list);

      for (const item of newItems) {
        this.broadcastMutation({
          type: 'item_upsert',
          listId: list.id,
          item
        });
      }

      this.isImportModalOpen = false;
    },

    async updateItem(listId, itemId, { text, details, folderId, priority }) {
      const trimmedText = (text || '').trim();
      if (!trimmedText) return;

      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.items)) return;

      const item = list.items.find(i => i.id === itemId);
      if (!item) return;

      const trimmedDetails = details !== undefined ? (details || '').trim() : (item.details || '');
      const targetFolderId = folderId !== undefined ? (folderId || null) : (item.folderId || null);
      const targetPriority = priority !== undefined ? normalizePriority(priority) : normalizePriority(item.priority);

      if (
        item.text === trimmedText &&
        (item.details || '') === trimmedDetails &&
        (item.folderId || null) === targetFolderId &&
        normalizePriority(item.priority) === targetPriority
      ) {
        return;
      }

      this.clearSampleFlag(list);
      item.text = trimmedText;
      item.details = trimmedDetails;
      item.folderId = targetFolderId;
      item.priority = targetPriority;
      item.updatedAt = Date.now();
      list.updatedAt = item.updatedAt;

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'item_upsert',
        listId: list.id,
        item
      });
    },

    async updateItemText(listId, itemId, newText, newDetails = undefined) {
      return this.updateItem(listId, itemId, { text: newText, details: newDetails });
    },

    async updateItemStatus(listId, itemId, newStatus) {
      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.items)) return;

      const item = list.items.find(i => i.id === itemId);
      if (!item) return;

      this.clearSampleFlag(list);
      item.status = newStatus;
      item.updatedAt = Date.now();
      list.updatedAt = item.updatedAt;

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'item_upsert',
        listId: list.id,
        item
      });
    },

    async moveItemPosition(listId, itemId, direction) {
      const list = this.lists.find(l => l.id === listId);
      if (!list || !Array.isArray(list.items)) return;

      const currentItem = list.items.find(i => i.id === itemId);
      if (!currentItem) return;

      const currentFolderId = currentItem.folderId || null;
      // Sort items by position to find adjacent target within same folder partition
      const visibleItems = [...list.items]
        .filter(i => (this.showDeleted || i.status !== 'deleted') && (i.folderId || null) === currentFolderId)
        .sort((a, b) => (a.position || 0) - (b.position || 0));

      const currentIndex = visibleItems.findIndex(i => i.id === itemId);
      if (currentIndex === -1) return;

      const targetIndex = direction === 'up' ? currentIndex - 1 : currentIndex + 1;
      if (targetIndex < 0 || targetIndex >= visibleItems.length) return;

      const targetItem = visibleItems[targetIndex];

      this.clearSampleFlag(list);
      const now = Date.now();
      const tempPos = currentItem.position;
      currentItem.position = targetItem.position;
      targetItem.position = tempPos;

      currentItem.updatedAt = now;
      targetItem.updatedAt = now + 1;
      list.updatedAt = now + 1;

      await dbSaveList(list);
      this.broadcastMutation({
        type: 'item_upsert',
        listId: list.id,
        item: currentItem
      });
      this.broadcastMutation({
        type: 'item_upsert',
        listId: list.id,
        item: targetItem
      });
    },

    // --- Deterministic LWW Synchronization Protocol (Hybrid: Persistent Server + P2P) ---

    async syncNow() {
      if (this.isSyncing) return;
      this.isSyncing = true;
      syncLogger.info('SYNC', 'User initiated manual sync request');

      try {
        let serverSynced = false;
        if (this.serverUrl && this.roomCredentials) {
          if (serverSync.isConnected()) {
            serverSync.pushState(this.getSyncableLists());
            serverSynced = true;
          } else {
            serverSync.triggerSyncNow();
          }
        }

        let res = { success: true, activePeers: 0, serverSynced };
        if (this.p2pEnabled && this.roomCredentials) {
          res = syncEngine.triggerSyncNow() || res;
          if (this.syncState.peerCount > 0) {
            this.broadcastSyncState();
          }
        } else if (!this.roomCredentials) {
          res = { success: false, reason: 'no_room', activePeers: 0, serverSynced: false };
        }

        return { ...res, serverSynced };
      } finally {
        setTimeout(() => {
          this.isSyncing = false;
        }, 1000);
      }
    },

    broadcastSyncState() {
      const syncable = this.getSyncableLists();
      if (this.p2pEnabled) {
        syncLogger.info('SYNC', `Broadcasting state snapshot (${syncable.length} lists) to P2P peers`);
        syncEngine.broadcast({
          type: 'sync_state',
          lists: syncable,
          sentAt: Date.now()
        });
      }
      if (this.serverUrl && serverSync.isConnected()) {
        serverSync.pushState(syncable);
      }
    },

    broadcastMutation(mutation) {
      syncLogger.debug('SYNC', `Broadcasting mutation ${mutation.type}`);

      // 1. Direct P2P broadcast (when P2P enabled)
      if (this.p2pEnabled) {
        const sentCount = syncEngine.broadcast({
          type: 'mutation',
          mutation,
          sentAt: Date.now()
        });
        if (sentCount === 0) {
          syncEngine.triggerDiscovery();
        }
      }

      // 2. Persistent Sync Server push (when configured)
      if (this.serverUrl) {
        if (serverSync.isConnected()) {
          serverSync.sendMutation(mutation);
        } else {
          this.pendingServerChanges = (this.pendingServerChanges || 0) + 1;
          dbSetConfig('pendingServerChanges', this.pendingServerChanges).catch(() => {});
        }
      }
    },

    recordServerSynced() {
      const now = Date.now();
      this.lastServerSyncAt = now;
      this.pendingServerChanges = 0;
      serverSync.setLastSyncAt(now);
      dbSetConfig('lastServerSyncAt', now).catch(() => {});
      dbSetConfig('pendingServerChanges', 0).catch(() => {});
    },

    handleServerMessage(msg) {
      if (!msg || !msg.type) return;

      switch (msg.type) {
        case 'server_connected': {
          // Immediately exchange state on connect (uploads offline edits & pulls newer server data in 1 round-trip)
          const syncable = this.getSyncableLists();
          syncLogger.info('SERVER', `Syncing ${syncable.length} local list(s) with server...`);
          serverSync.pushState(syncable);
          break;
        }

        case 'server_sync_ack': {
          if (msg.serverHadNewerData && Array.isArray(msg.lists)) {
            syncLogger.success('SERVER', `Merged newer state from server (${msg.lists.length} lists)`);
            this.mergeRemoteState(msg.lists);
          } else {
            syncLogger.success('SERVER', 'Local state synchronized with server');
          }
          this.recordServerSynced();
          break;
        }

        case 'server_sync_state': {
          if (Array.isArray(msg.lists)) {
            syncLogger.success('SERVER', `Received state update from server (${msg.lists.length} lists)`);
            const hasNewerLocalData = this.mergeRemoteState(msg.lists);
            if (hasNewerLocalData) {
              syncLogger.info('SERVER', 'Local state has newer updates -> pushing merged state back to server');
              serverSync.pushState(this.getSyncableLists());
            } else {
              this.recordServerSynced();
            }
          }
          break;
        }

        case 'server_mutation': {
          if (msg.mutation) {
            syncLogger.info('SERVER', `Applying live server mutation: ${msg.mutation.type}`);
            this.applyRemoteMutation(msg.mutation);
            const now = Date.now();
            this.lastServerSyncAt = now;
            dbSetConfig('lastServerSyncAt', now).catch(() => {});
          }
          break;
        }

        case 'server_mutation_ack': {
          this.recordServerSynced();
          break;
        }
      }
    },

    handlePeerMessage(msg, fromPeerId) {
      if (!msg || !msg.type) return;

      switch (msg.type) {
        case 'channel_opened':
        case 'request_sync': {
          const syncable = this.getSyncableLists();
          syncLogger.info('SYNC', `Peer ${fromPeerId} requested sync state (${syncable.length} lists)`);
          syncEngine.sendToPeer(fromPeerId, {
            type: 'sync_state',
            lists: syncable,
            sentAt: Date.now()
          });
          break;
        }

        case 'sync_state':
          if (Array.isArray(msg.lists)) {
            syncLogger.success('SYNC', `Received state from ${fromPeerId} (${msg.lists.length} lists)`);
            const hasNewerLocalData = this.mergeRemoteState(msg.lists);
            if (hasNewerLocalData) {
              syncLogger.info('SYNC', `Local state has newer updates -> replying with merged state to ${fromPeerId}`);
              syncEngine.sendToPeer(fromPeerId, {
                type: 'sync_state',
                lists: this.getSyncableLists(),
                sentAt: Date.now()
              });
            }
            // If server is also connected, forward merged state so server stays up to date
            if (this.serverUrl && serverSync.isConnected()) {
              serverSync.pushState(this.getSyncableLists());
            }
          }
          break;

        case 'mutation':
          if (msg.mutation) {
            syncLogger.info('SYNC', `Applying remote mutation from ${fromPeerId}: ${msg.mutation.type}`);
            this.applyRemoteMutation(msg.mutation);
            // Mirror P2P mutation to sync server if connected
            if (this.serverUrl && serverSync.isConnected()) {
              serverSync.sendMutation(msg.mutation);
            }
          }
          break;
      }
    },

    /**
     * Deterministic Last-Write-Wins comparison helper
     * Rules:
     * 1. Compare updatedAt timestamps
     * 2. If equal, lexicographical compare of UUID
     */
    isRemoteWinning(remoteUpdatedAt, remoteId, localUpdatedAt, localId) {
      if (remoteUpdatedAt > localUpdatedAt) return true;
      if (remoteUpdatedAt < localUpdatedAt) return false;
      return remoteId > localId;
    },

    applyRemoteMutation(mutation) {
      if (!mutation || !mutation.type) return;

      let changed = false;

      switch (mutation.type) {
        case 'list_upsert': {
          const remoteList = mutation.list;
          if (!remoteList || !remoteList.id || remoteList.isSample) return;
          const localList = this.lists.find(l => l.id === remoteList.id);

          if (!localList) {
            this.lists.push(remoteList);
            changed = true;
          } else {
            changed = this.mergeSingleList(localList, remoteList);
          }
          break;
        }

        case 'list_metadata': {
          const { listId, name, status, updatedAt } = mutation;
          const localList = this.lists.find(l => l.id === listId);
          if (localList) {
            if (this.isRemoteWinning(updatedAt, listId, localList.updatedAt, localList.id)) {
              localList.name = name;
              localList.status = status;
              localList.updatedAt = updatedAt;
              changed = true;
            }
          }
          break;
        }

        case 'list_reset': {
          const { listId, updatedAt, items } = mutation;
          const localList = this.lists.find(l => l.id === listId);
          if (localList && Array.isArray(items)) {
            for (const remoteItem of items) {
              const localItem = localList.items.find(i => i.id === remoteItem.id);
              if (localItem) {
                if (this.isRemoteWinning(remoteItem.updatedAt, remoteItem.id, localItem.updatedAt, localItem.id)) {
                  localItem.status = remoteItem.status;
                  localItem.updatedAt = remoteItem.updatedAt;
                  changed = true;
                }
              }
            }
            if (updatedAt > localList.updatedAt) {
              localList.updatedAt = updatedAt;
              changed = true;
            }
          }
          break;
        }

        case 'folder_upsert': {
          const { listId, folder: remoteFolder } = mutation;
          if (!remoteFolder || !remoteFolder.id) return;

          const localList = this.lists.find(l => l.id === listId);
          if (!localList) return;

          if (!Array.isArray(localList.folders)) {
            localList.folders = [];
          }

          const localFolder = localList.folders.find(f => f.id === remoteFolder.id);
          if (!localFolder) {
            localList.folders.push({
              ...remoteFolder,
              parentId: remoteFolder.parentId || null,
              status: remoteFolder.status === 'deleted' ? 'deleted' : 'active'
            });
            if (remoteFolder.updatedAt > localList.updatedAt) {
              localList.updatedAt = remoteFolder.updatedAt;
            }
            changed = true;
          } else {
            if (this.isRemoteWinning(remoteFolder.updatedAt, remoteFolder.id, localFolder.updatedAt, localFolder.id)) {
              localFolder.name = remoteFolder.name;
              localFolder.parentId = remoteFolder.parentId !== undefined ? remoteFolder.parentId : (localFolder.parentId || null);
              localFolder.position = remoteFolder.position;
              localFolder.isCollapsed = !!remoteFolder.isCollapsed;
              localFolder.status = remoteFolder.status === 'deleted' ? 'deleted' : 'active';
              localFolder.updatedAt = remoteFolder.updatedAt;
              if (remoteFolder.updatedAt > localList.updatedAt) {
                localList.updatedAt = remoteFolder.updatedAt;
              }
              changed = true;
            }
          }
          break;
        }

        case 'folder_delete': {
          const { listId, folderId, fallbackParentId, deleteItems, updatedAt } = mutation;
          const localList = this.lists.find(l => l.id === listId);
          if (!localList) return;
          if (!Array.isArray(localList.folders)) localList.folders = [];

          const ts = updatedAt || Date.now();
          const deletedFolder = localList.folders.find(f => f.id === folderId);
          const resolvedParentId = fallbackParentId !== undefined
            ? (fallbackParentId || null)
            : (deletedFolder ? (deletedFolder.parentId || null) : null);

          // Reparent active children to fallbackParentId
          for (const f of localList.folders) {
            if (f.status !== 'deleted' && f.parentId === folderId) {
              f.parentId = resolvedParentId;
              f.updatedAt = ts;
            }
          }

          if (!deletedFolder) {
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
          } else if (ts >= (deletedFolder.updatedAt || 0) || deletedFolder.status !== 'deleted') {
            if (ts >= (deletedFolder.updatedAt || 0)) {
              deletedFolder.status = 'deleted';
              deletedFolder.updatedAt = ts;
              changed = true;
            }
          }

          if (this.activeTargetFolderId === folderId) {
            this.activeTargetFolderId = resolvedParentId;
          }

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
          const { listId, item: remoteItem } = mutation;
          if (!remoteItem || !remoteItem.id) return;

          const localList = this.lists.find(l => l.id === listId);
          if (!localList) return;

          if (!Array.isArray(localList.items)) {
            localList.items = [];
          }

          const localItem = localList.items.find(i => i.id === remoteItem.id);
          if (!localItem) {
            localList.items.push({
              ...remoteItem,
              priority: normalizePriority(remoteItem.priority)
            });
            if (remoteItem.updatedAt > localList.updatedAt) {
              localList.updatedAt = remoteItem.updatedAt;
            }
            changed = true;
          } else {
            if (this.isRemoteWinning(remoteItem.updatedAt, remoteItem.id, localItem.updatedAt, localItem.id)) {
              localItem.text = remoteItem.text;
              localItem.details = remoteItem.details || '';
              localItem.priority = normalizePriority(remoteItem.priority);
              localItem.folderId = remoteItem.folderId || null;
              localItem.status = remoteItem.status;
              localItem.position = remoteItem.position;
              localItem.updatedAt = remoteItem.updatedAt;
              if (remoteItem.updatedAt > localList.updatedAt) {
                localList.updatedAt = remoteItem.updatedAt;
              }
              changed = true;
            }
          }
          break;
        }
      }

      if (changed) {
        dbSaveAllLists(this.lists).catch(e => console.error('Save error after mutation:', e));
      }
    },

    mergeSingleList(localList, remoteList) {
      let changed = false;

      // 1. Compare list metadata (name & status)
      if (this.isRemoteWinning(remoteList.updatedAt, remoteList.id, localList.updatedAt, localList.id)) {
        localList.name = remoteList.name;
        localList.status = remoteList.status;
        localList.updatedAt = remoteList.updatedAt;
        changed = true;
      }

      // 2. Merge folders independently (Folder LWW with tombstones)
      if (!Array.isArray(localList.folders)) localList.folders = [];
      const remoteFolders = Array.isArray(remoteList.folders) ? remoteList.folders : [];

      for (const remoteFolder of remoteFolders) {
        if (!remoteFolder || !remoteFolder.id) continue;
        const localFolder = localList.folders.find(f => f.id === remoteFolder.id);
        if (!localFolder) {
          localList.folders.push({
            ...remoteFolder,
            parentId: remoteFolder.parentId || null,
            status: remoteFolder.status === 'deleted' ? 'deleted' : 'active'
          });
          changed = true;
        } else {
          if (this.isRemoteWinning(remoteFolder.updatedAt, remoteFolder.id, localFolder.updatedAt, localFolder.id)) {
            localFolder.name = remoteFolder.name;
            localFolder.parentId = remoteFolder.parentId !== undefined ? remoteFolder.parentId : (localFolder.parentId || null);
            localFolder.position = remoteFolder.position;
            localFolder.isCollapsed = !!remoteFolder.isCollapsed;
            localFolder.status = remoteFolder.status === 'deleted' ? 'deleted' : 'active';
            localFolder.updatedAt = remoteFolder.updatedAt;
            changed = true;
          }
        }
      }

      // 3. Merge items independently (Item LWW)
      if (!Array.isArray(localList.items)) localList.items = [];
      const remoteItems = Array.isArray(remoteList.items) ? remoteList.items : [];

      for (const remoteItem of remoteItems) {
        if (!remoteItem || !remoteItem.id) continue;
        const localItem = localList.items.find(i => i.id === remoteItem.id);
        if (!localItem) {
          localList.items.push({
            ...remoteItem,
            priority: normalizePriority(remoteItem.priority)
          });
          changed = true;
        } else {
          if (this.isRemoteWinning(remoteItem.updatedAt, remoteItem.id, localItem.updatedAt, localItem.id)) {
            localItem.text = remoteItem.text;
            localItem.details = remoteItem.details || '';
            localItem.priority = normalizePriority(remoteItem.priority);
            localItem.folderId = remoteItem.folderId || null;
            localItem.status = remoteItem.status;
            localItem.position = remoteItem.position;
            localItem.updatedAt = remoteItem.updatedAt;
            changed = true;
          }
        }
      }

      return changed;
    },

    mergeRemoteState(remoteLists) {
      let localChanged = false;
      let hasLocalNewerData = false;

      const realRemoteLists = (remoteLists || []).filter(r => r && r.id && !r.isSample);

      // Replace untouched local sample lists when real remote lists arrive
      if (realRemoteLists.some(r => r.status !== 'deleted')) {
        const sampleLists = this.lists.filter(l => l.isSample);
        if (sampleLists.length > 0) {
          this.lists = this.lists.filter(l => !l.isSample);
          for (const sample of sampleLists) {
            dbDeleteList(sample.id).catch(() => {});
          }
          localChanged = true;
        }
      }

      for (const remoteList of realRemoteLists) {
        const localList = this.lists.find(l => l.id === remoteList.id);
        if (!localList) {
          this.lists.push(remoteList);
          localChanged = true;
        } else {
          const listChanged = this.mergeSingleList(localList, remoteList);
          if (listChanged) localChanged = true;
          if (localList.updatedAt > remoteList.updatedAt) {
            hasLocalNewerData = true;
          }
        }
      }

      // Check if local has real lists unknown to remote
      for (const localList of this.lists) {
        if (!localList.isSample && !realRemoteLists.some(r => r.id === localList.id)) {
          hasLocalNewerData = true;
        }
      }

      // Ensure activeListId points to a valid active list
      if (!this.activeListId || !this.lists.some(l => l.id === this.activeListId && l.status === 'active')) {
        const firstActive = this.lists.find(l => l.status === 'active');
        if (firstActive) {
          this.activeListId = firstActive.id;
          dbSetConfig('activeListId', firstActive.id).catch(() => {});
        }
      }

      if (localChanged) {
        dbSaveAllLists(this.lists).catch(e => console.error('Save all lists failed:', e));
      }

      return hasLocalNewerData;
    }
  }
});
