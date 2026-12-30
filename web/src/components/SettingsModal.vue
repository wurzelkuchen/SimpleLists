<template>
  <div class="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-3 sm:p-4 select-none">
    <div class="w-full max-w-xl bg-[#FEF7FF] border border-[#CAC4D0] rounded-3xl shadow-2xl p-5 sm:p-6 overflow-hidden flex flex-col max-h-[92vh]">
      <!-- Header -->
      <div class="flex items-center justify-between mb-3 pb-2.5 border-b border-[#E6E0E9]">
        <div class="flex items-center space-x-3">
          <div class="w-9 h-9 rounded-2xl bg-[#E8DEF8] text-[#21005D] flex items-center justify-center font-bold shadow-sm">
            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
          </div>
          <div>
            <h3 class="text-base sm:text-lg font-extrabold uppercase tracking-tight text-[#1D1B20]">Settings & Sync</h3>
            <p class="text-xs font-semibold uppercase tracking-wider text-[#49454F]">Hybrid Server + P2P Sync</p>
          </div>
        </div>
        <button
          @click="store.isSettingsModalOpen = false"
          class="p-2 rounded-full text-[#49454F] hover:text-[#1D1B20] hover:bg-[#F3F0F7] active:scale-95 transition-all"
        >
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <!-- Settings Content -->
      <div class="flex-1 overflow-y-auto space-y-4 pr-1 text-xs sm:text-sm">
        <!-- Hybrid Live Status & Manual Sync Card -->
        <div class="bg-white border border-[#CAC4D0] rounded-2xl p-4 space-y-3.5 shadow-sm">
          <!-- Status Row 1: Persistent Sync Server -->
          <div class="flex items-center justify-between gap-2">
            <div>
              <span class="font-bold text-[#1D1B20] uppercase tracking-wider text-xs block">Sync Server</span>
              <span class="text-[11px] text-[#49454F]">
                <template v-if="store.serverUrl && lastSyncedRelative">
                  Last synced: {{ lastSyncedRelative }}
                </template>
                <template v-else-if="store.serverUrl">
                  Persistent JSON storage
                </template>
                <template v-else>
                  Optional always-on sync server
                </template>
              </span>
            </div>
            <span
              class="px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider shadow-sm flex items-center space-x-1.5 shrink-0"
              :class="serverBadgeClass"
            >
              <span class="w-2 h-2 rounded-full" :class="serverDotClass"></span>
              <span>{{ serverBadgeText }}</span>
            </span>
          </div>

          <!-- Status Row 2: P2P Mesh -->
          <div class="flex items-center justify-between gap-2 pt-2 border-t border-[#E6E0E9]/80">
            <div>
              <span class="font-bold text-[#1D1B20] uppercase tracking-wider text-xs block">Direct P2P Mesh</span>
              <span class="text-[11px] text-[#49454F]">
                {{ store.p2pEnabled ? 'Encrypted WebRTC device-to-device channels' : 'Disabled in settings' }}
              </span>
            </div>
            <span
              class="px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider shadow-sm flex items-center space-x-1.5 shrink-0"
              :class="p2pBadgeClass"
            >
              <span class="w-2 h-2 rounded-full" :class="p2pDotClass"></span>
              <span>{{ p2pBadgeText }}</span>
            </span>
          </div>

          <!-- Calm pending changes info (when server configured & temporarily unreachable) -->
          <div
            v-if="store.serverUrl && store.serverState.status !== 'connected' && store.pendingServerChanges > 0"
            class="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-[11px] text-amber-900 flex items-center space-x-2"
          >
            <span>💾</span>
            <span>
              <strong>{{ store.pendingServerChanges }}</strong> local {{ store.pendingServerChanges === 1 ? 'change' : 'changes' }} saved safely on this device — will sync automatically once the server is reachable.
            </span>
          </div>

          <!-- Auth error banner -->
          <div
            v-if="store.serverState.status === 'auth_error'"
            class="bg-rose-50 border border-rose-200 rounded-xl p-3 text-[11px] text-rose-900 space-y-1"
          >
            <div class="font-bold">Room Authentication Mismatch</div>
            <p class="text-rose-800">
              {{ store.serverState.error }}
            </p>
          </div>

          <!-- Clock skew notice -->
          <div
            v-else-if="store.serverState.status === 'connected' && store.serverState.clockDriftMs > 15000"
            class="bg-amber-50 border border-amber-200 rounded-xl p-2.5 text-[11px] text-amber-900"
          >
            ⏱️ Notice: Device clock differs from server by ~{{ Math.round(store.serverState.clockDriftMs / 1000) }}s. Automatic time sync on your device keeps LWW merges accurate.
          </div>

          <!-- PRIMARY ACTION: SYNC NOW BUTTON -->
          <div class="pt-1">
            <button
              @click="handleManualSync"
              :disabled="store.isSyncing"
              class="w-full py-3 px-4 bg-[#6750A4] hover:bg-[#533f86] active:scale-[0.99] disabled:opacity-75 text-white rounded-2xl font-bold uppercase tracking-wider text-xs sm:text-sm shadow-md transition-all flex items-center justify-center space-x-2.5"
            >
              <svg
                class="w-5 h-5"
                :class="{ 'animate-spin': store.isSyncing }"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>{{ store.isSyncing ? 'Synchronizing...' : 'Sync Now' }}</span>
            </button>

            <p v-if="syncFeedback" class="text-[11px] font-semibold text-emerald-800 text-center mt-2 animate-fade-in">
              {{ syncFeedback }}
            </p>
          </div>

          <div class="grid grid-cols-2 gap-2 text-[11px] font-mono text-[#49454F] pt-1">
            <div class="bg-[#F3F0F7] p-2.5 rounded-xl border border-[#CAC4D0]/60">
              <span class="text-[#79747E] block text-[10px] uppercase font-bold font-sans">Room ID</span>
              <span class="text-[#1D1B20] font-bold truncate block">{{ store.syncState.roomId || store.roomCredentials?.roomId ? (store.syncState.roomId || store.roomCredentials?.roomId).substring(0, 12) + '...' : 'Not Joined' }}</span>
            </div>
            <div class="bg-[#F3F0F7] p-2.5 rounded-xl border border-[#CAC4D0]/60">
              <span class="text-[#79747E] block text-[10px] uppercase font-bold font-sans">My Peer ID</span>
              <span class="text-[#1D1B20] font-bold truncate block">{{ store.syncState.myPeerId || 'N/A' }}</span>
            </div>
          </div>

          <!-- Rate Limit Cooldown Notice Banner -->
          <div v-if="store.p2pEnabled && store.syncState.isRateLimited" class="bg-rose-50 border border-rose-200 rounded-xl p-3 text-[11px] text-rose-900 space-y-1">
            <div class="font-bold">Relay Rate Limit Cooldown</div>
            <p class="text-rose-800 leading-normal">
              Public relay rate limit reached. Resuming discovery in <strong>{{ store.syncState.rateLimitRemaining }}s</strong>. Incoming connections & server sync stay active.
            </p>
          </div>
        </div>

        <!-- QR DEVICE PAIRING CARD -->
        <div class="bg-white border border-[#CAC4D0] rounded-2xl p-4 space-y-3 shadow-sm">
          <div>
            <div class="font-bold text-[#1D1B20] uppercase tracking-wider text-xs">Pair Another Device (QR Code)</div>
            <p class="text-[11px] text-[#49454F] mt-0.5 leading-relaxed">
              Transfer your shared phrase, sync server URL, and sync mode to a phone or laptop in a single scan.
            </p>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <button
              type="button"
              @click="openQrModal('show')"
              :disabled="!store.sharedPhrase"
              class="py-2.5 px-3 bg-[#E8DEF8] hover:bg-[#D8C8F2] active:scale-95 disabled:opacity-40 text-[#21005D] border border-[#CAC4D0] rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center space-x-1.5"
            >
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M3 3h6v6H3V3zm12 0h6v6h-6V3zM3 15h6v6H3v-6zm13 0h2v2h-2v-2zm2 2h3v4h-4v-2m-1-2v4m-2-4h2" />
              </svg>
              <span>Show QR</span>
            </button>
            <button
              type="button"
              @click="openQrModal('scan')"
              class="py-2.5 px-3 bg-[#F3F0F7] hover:bg-[#E8DEF8] active:scale-95 text-[#1D1B20] border border-[#CAC4D0] rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center space-x-1.5"
            >
              <svg class="w-4 h-4 text-[#6750A4]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
              </svg>
              <span>Scan QR</span>
            </button>
          </div>
        </div>

        <!-- UNIFIED SYNC SERVER (SINGLE URL) & HYBRID OPTIONS CARD -->
        <div class="bg-white border border-[#CAC4D0] rounded-2xl p-4 space-y-3.5 shadow-sm">
          <div class="flex items-center justify-between">
            <div>
              <label class="block font-bold text-[#1D1B20] text-xs uppercase tracking-wider">
                Sync Server URL (Optional)
              </label>
              <p class="text-[11px] text-[#49454F] mt-0.5">
                Single URL for persistent JSON sync & optional private signaling.
              </p>
            </div>
          </div>

          <div class="flex items-center space-x-2">
            <input
              v-model="serverUrlInput"
              type="text"
              placeholder="e.g. my-server.ts.net or ws://192.168.1.50:8080"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="off"
              spellcheck="false"
              class="flex-1 bg-[#F3F0F7] border border-[#CAC4D0] rounded-xl px-3 py-2 text-xs text-[#1D1B20] font-mono focus:outline-none focus:border-[#6750A4]"
              @keydown.enter.prevent="saveServerUrl"
            />
            <button
              type="button"
              @click="handleTestServer"
              :disabled="isTestingServer || !serverUrlInput.trim()"
              class="px-3 py-2 bg-[#F3F0F7] hover:bg-[#E8DEF8] active:scale-95 disabled:opacity-40 border border-[#CAC4D0] text-[#1D1B20] rounded-xl text-xs font-bold uppercase tracking-wider"
            >
              {{ isTestingServer ? '...' : 'Test' }}
            </button>
            <button
              type="button"
              @click="saveServerUrl"
              class="px-3.5 py-2 bg-[#6750A4] hover:bg-[#533f86] active:scale-95 text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-sm"
            >
              Save
            </button>
          </div>

          <!-- Test / Save feedback -->
          <div
            v-if="serverTestResult"
            class="p-2.5 rounded-xl text-[11px] font-semibold border"
            :class="serverTestResult.ok ? 'bg-emerald-50 text-emerald-900 border-emerald-200' : 'bg-amber-50 text-amber-900 border-amber-200'"
          >
            <template v-if="serverTestResult.ok">
              ✅ Reachable ({{ serverTestResult.latencyMs }} ms · v{{ serverTestResult.version }}<template v-if="serverTestResult.syncEnabled"> · JSON Sync Ready</template>)
            </template>
            <template v-else>
              ⚠️ {{ serverTestResult.error }}
            </template>
          </div>

          <!-- Mixed content hint for HTTPS browser pages -->
          <div
            v-if="showMixedContentHint"
            class="p-2.5 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 leading-relaxed"
          >
            🔒 You opened this app over HTTPS. Browsers block plain <code>ws://</code> — use <code>wss://</code> (e.g. via TLS / reverse proxy) for browser access.
          </div>

          <!-- Quick Presets & Clear -->
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              @click="applyServerPreset('ws://localhost:8080')"
              class="px-2.5 py-1 bg-[#F3F0F7] hover:bg-[#E8DEF8] border border-[#CAC4D0] rounded-lg text-[11px] font-mono text-[#1D1B20] transition-colors"
            >
              localhost:8080
            </button>
            <button
              type="button"
              @click="applyServerPreset('ws://10.0.2.2:8080')"
              class="px-2.5 py-1 bg-[#F3F0F7] hover:bg-[#E8DEF8] border border-[#CAC4D0] rounded-lg text-[11px] font-mono text-[#1D1B20] transition-colors"
              title="Android Emulator host loopback"
            >
              10.0.2.2:8080
            </button>
            <button
              v-if="store.serverUrl || serverUrlInput"
              type="button"
              @click="clearServerUrl"
              class="px-2.5 py-1 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-lg text-[11px] font-semibold text-rose-800 transition-colors ml-auto"
            >
              Remove Server
            </button>
          </div>

          <!-- Hybrid Sync Toggles -->
          <div class="pt-2.5 border-t border-[#E6E0E9] space-y-2.5">
            <label class="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <span class="font-bold text-[#1D1B20] text-xs block">Direct P2P Sync (WebRTC)</span>
                <span class="text-[11px] text-[#49454F] leading-snug block">
                  Keep direct device-to-device syncing active alongside your server.
                </span>
              </div>
              <input
                type="checkbox"
                :checked="store.p2pEnabled"
                @change="toggleP2p($event.target.checked)"
                class="mt-1 h-4 w-4 accent-[#6750A4] rounded cursor-pointer shrink-0"
              />
            </label>

            <label v-if="store.p2pEnabled" class="flex items-start justify-between gap-3 cursor-pointer">
              <div>
                <span class="font-bold text-[#1D1B20] text-xs block">Public P2P Discovery Relay (ntfy.sh)</span>
                <span class="text-[11px] text-[#49454F] leading-snug block">
                  Allows P2P discovery even when your server is unreachable. Turn off for 100% private traffic using only your server URL.
                </span>
              </div>
              <input
                type="checkbox"
                :checked="store.usePublicRelay"
                @change="togglePublicRelay($event.target.checked)"
                class="mt-1 h-4 w-4 accent-[#6750A4] rounded cursor-pointer shrink-0"
              />
            </label>
          </div>

          <!-- Non-destructive reassurance -->
          <div class="p-2.5 bg-[#F3F0F7] rounded-xl border border-[#CAC4D0]/60 text-[11px] text-[#49454F] leading-relaxed">
            💡 When your server is reachable, lists merge and save to JSON automatically. When unreachable, everything stays saved locally and syncs as soon as the server comes back.
          </div>
        </div>

        <!-- Phrase Configuration Card -->
        <div class="bg-white border border-[#CAC4D0] rounded-2xl p-4 space-y-3 shadow-sm">
          <div class="flex items-center justify-between">
            <div>
              <div class="font-bold text-[#1D1B20] uppercase tracking-wider text-xs">Shared Phrase</div>
              <div class="text-xs text-[#49454F] font-mono mt-0.5 font-bold">{{ store.maskedPhrase || 'None' }}</div>
            </div>
            <button
              @click="confirmResetPhrase"
              class="px-3.5 py-1.5 bg-red-100 hover:bg-red-200 border border-red-300 text-red-800 rounded-xl text-xs font-bold uppercase tracking-wider transition-all active:scale-95"
            >
              Change
            </button>
          </div>
          <p class="text-[11px] font-medium text-[#49454F]">
            Devices using this exact phrase share the same sync room (both on P2P and on your sync server).
          </p>
        </div>

        <!-- DETAILED SYNC LOGS & DIAGNOSTICS CONSOLE -->
        <div class="bg-white border border-[#CAC4D0] rounded-2xl p-4 space-y-2.5 shadow-sm">
          <div class="flex items-center justify-between">
            <div class="flex items-center space-x-2">
              <span class="font-bold text-[#1D1B20] uppercase tracking-wider text-xs">Live Sync Logs</span>
              <span class="px-2 py-0.5 bg-[#E8DEF8] text-[#21005D] text-[10px] font-bold rounded-full font-mono">
                {{ filteredLogs.length }}
              </span>
            </div>
            <div class="flex items-center space-x-1.5">
              <button
                @click="copyLogs"
                class="px-2.5 py-1 bg-[#F3F0F7] hover:bg-[#E8DEF8] active:scale-95 border border-[#CAC4D0] text-[#1D1B20] rounded-lg text-[11px] font-semibold transition-colors flex items-center space-x-1"
                title="Copy full logs to clipboard"
              >
                <svg class="w-3.5 h-3.5 text-[#6750A4]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3" />
                </svg>
                <span>{{ copiedText ? 'Copied!' : 'Copy' }}</span>
              </button>
              <button
                @click="clearLogs"
                class="px-2.5 py-1 bg-[#F3F0F7] hover:bg-red-50 text-[#49454F] hover:text-red-700 active:scale-95 border border-[#CAC4D0] rounded-lg text-[11px] font-semibold transition-colors"
                title="Clear in-memory logs"
              >
                Clear
              </button>
            </div>
          </div>

          <!-- Category filter buttons -->
          <div class="flex items-center space-x-1 overflow-x-auto pb-1 text-[11px]">
            <button
              v-for="cat in ['ALL', 'SERVER', 'SYNC', 'SIGNAL', 'WEBRTC']"
              :key="cat"
              @click="activeCategory = cat"
              class="px-2 py-0.5 rounded-md font-bold uppercase tracking-wider text-[10px] transition-colors"
              :class="activeCategory === cat ? 'bg-[#6750A4] text-white' : 'bg-[#F3F0F7] text-[#49454F] hover:bg-[#E8DEF8]'"
            >
              {{ cat }}
            </button>
          </div>

          <!-- Terminal Log Window -->
          <div
            ref="logContainer"
            class="bg-[#1D1B20] text-neutral-100 rounded-xl p-3 font-mono text-[11px] h-44 overflow-y-auto space-y-1.5 border border-[#49454F]/40 shadow-inner select-text"
          >
            <div v-if="filteredLogs.length === 0" class="text-neutral-500 italic py-6 text-center">
              No logs in this category. Tap "Sync Now" to trigger sync.
            </div>

            <div
              v-for="log in filteredLogs"
              :key="log.id"
              class="leading-tight break-all transition-colors flex items-start space-x-1.5"
            >
              <span class="text-neutral-500 shrink-0 text-[10px]">{{ log.time }}</span>
              <span
                class="px-1 py-0.2 rounded text-[9px] font-extrabold uppercase shrink-0"
                :class="getCategoryBadgeClass(log.category)"
              >
                {{ log.category }}
              </span>
              <span
                class="flex-1"
                :class="getLevelTextClass(log.level)"
              >
                {{ log.message }}
              </span>
            </div>
          </div>
        </div>

        <!-- Backup / Export Data -->
        <div class="bg-white border border-[#CAC4D0] rounded-2xl p-4 space-y-2 shadow-sm">
          <div class="font-bold text-[#1D1B20] text-xs uppercase tracking-wider">Data Backup & Export</div>
          <div class="flex items-center space-x-2 pt-1">
            <button
              @click="exportJsonBackup"
              class="px-3.5 py-2 bg-[#F3F0F7] hover:bg-[#E8DEF8] border border-[#CAC4D0] text-[#1D1B20] rounded-xl text-xs font-bold uppercase tracking-wider transition-colors flex items-center space-x-1.5 active:scale-95"
            >
              <svg class="w-4 h-4 text-[#6750A4]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span>Export JSON</span>
            </button>
            <label
              class="px-3.5 py-2 bg-[#F3F0F7] hover:bg-[#E8DEF8] border border-[#CAC4D0] text-[#1D1B20] rounded-xl text-xs font-bold uppercase tracking-wider transition-colors flex items-center space-x-1.5 cursor-pointer active:scale-95"
            >
              <svg class="w-4 h-4 text-[#6750A4]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
              </svg>
              <span>Import JSON</span>
              <input type="file" accept=".json" @change="importJsonBackup" class="hidden" />
            </label>
          </div>
        </div>

        <!-- App Version & Updates -->
        <div class="bg-white border border-[#CAC4D0] rounded-2xl p-4 space-y-3 shadow-sm">
          <div class="flex items-center justify-between">
            <div>
              <div class="font-bold text-[#1D1B20] uppercase tracking-wider text-xs">App Version & Updates</div>
              <div class="text-[11px] text-[#49454F] mt-0.5">OTA dynamic bundle updates</div>
            </div>
            <span
              class="px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border"
              :class="isAndroidApp ? 'bg-[#E8DEF8] text-[#21005D] border-[#CAC4D0]' : 'bg-blue-50 text-blue-900 border-blue-200'"
            >
              {{ isAndroidApp ? 'Android App' : 'Web Browser' }}
            </span>
          </div>

          <div class="grid grid-cols-2 gap-2 text-[11px] font-mono text-[#49454F]">
            <div class="bg-[#F3F0F7] p-2.5 rounded-xl border border-[#CAC4D0]/60">
              <span class="text-[#79747E] block text-[10px] uppercase font-bold font-sans">Build Version</span>
              <span class="text-[#1D1B20] font-extrabold block text-xs">
                v{{ appVersion.versionName }}
                <span class="text-[10px] font-semibold text-[#6750A4] ml-1">#{{ appVersion.buildNumber }}</span>
              </span>
            </div>
            <div class="bg-[#F3F0F7] p-2.5 rounded-xl border border-[#CAC4D0]/60">
              <span class="text-[#79747E] block text-[10px] uppercase font-bold font-sans">Commit & Date</span>
              <span class="text-[#1D1B20] font-bold block truncate" :title="appVersion.gitSha">
                {{ appVersion.gitSha ? appVersion.gitSha.substring(0, 7) : 'dev' }}
                <span v-if="formattedBuildDate" class="text-[10px] text-[#79747E] font-normal font-sans ml-1">
                  ({{ formattedBuildDate }})
                </span>
              </span>
            </div>
          </div>

          <div
            v-if="updateCheckMessage"
            class="p-2.5 rounded-xl text-xs flex items-center space-x-2 border transition-all"
            :class="[
              updateCheckStatus === 'installed' ? 'bg-emerald-50 text-emerald-900 border-emerald-300' :
              updateCheckStatus === 'up-to-date' ? 'bg-[#F3F0F7] text-[#21005D] border-[#CAC4D0]' :
              updateCheckStatus === 'error' ? 'bg-rose-50 text-rose-900 border-rose-300' :
              'bg-amber-50 text-amber-900 border-amber-300'
            ]"
          >
            <svg
              v-if="isCheckingUpdate"
              class="w-4 h-4 animate-spin text-amber-700 shrink-0"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <span v-else class="text-sm shrink-0">
              {{ updateCheckStatus === 'installed' ? '🎉' : updateCheckStatus === 'up-to-date' ? '✓' : updateCheckStatus === 'error' ? '⚠️' : 'ℹ️' }}
            </span>
            <span class="font-medium flex-1">{{ updateCheckMessage }}</span>
          </div>

          <div class="flex items-center space-x-2 pt-1">
            <button
              @click="handleCheckForUpdates"
              :disabled="isCheckingUpdate"
              class="flex-1 py-2.5 px-3 bg-[#F3F0F7] hover:bg-[#E8DEF8] active:scale-95 disabled:opacity-60 text-[#1D1B20] rounded-xl text-xs font-bold uppercase tracking-wider border border-[#CAC4D0] transition-colors flex items-center justify-center space-x-1.5"
            >
              <svg
                class="w-4 h-4 text-[#6750A4]"
                :class="{ 'animate-spin': isCheckingUpdate }"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
              >
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>{{ isCheckingUpdate ? 'Checking...' : 'Check for Updates' }}</span>
            </button>

            <button
              v-if="updateCheckStatus === 'installed' || isAndroidApp"
              @click="reloadApp"
              class="py-2.5 px-3.5 bg-[#6750A4] hover:bg-[#533f86] active:scale-95 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition-colors shadow-sm flex items-center space-x-1"
              title="Reload web view and apply latest bundle"
            >
              <svg class="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>Reload</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Footer -->
      <div class="pt-3.5 border-t border-[#E6E0E9] flex justify-end">
        <button
          @click="store.isSettingsModalOpen = false"
          class="px-6 py-2.5 bg-[#6750A4] hover:bg-[#533f86] text-white rounded-2xl text-xs font-bold uppercase tracking-wider transition-colors shadow-sm active:scale-95"
        >
          Close
        </button>
      </div>
    </div>

    <!-- QR Pairing Modal -->
    <QrPairingModal
      v-if="isQrModalOpen"
      :initial-mode="qrModalMode"
      @close="isQrModalOpen = false"
      @paired="handleQrPaired"
    />
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue';
import { useListStore } from '../stores/listStore.js';
import { syncLogger } from '../services/logger.js';
import { testServerConnection, normalizeServerUrl, hasMixedContentRisk } from '../services/serverSync.js';
import QrPairingModal from './QrPairingModal.vue';

const store = useListStore();
const emit = defineEmits(['request-confirm']);

const serverUrlInput = ref(store.serverUrl || '');
const isTestingServer = ref(false);
const serverTestResult = ref(null);
const syncFeedback = ref('');
const copiedText = ref(false);
const activeCategory = ref('ALL');
const logEntries = ref(syncLogger.getLogs());
const logContainer = ref(null);
const nowTick = ref(Date.now());

const isQrModalOpen = ref(false);
const qrModalMode = ref('show');

const appVersion = ref({
  versionName: '1.0.0',
  buildNumber: 1,
  gitSha: '',
  builtAt: '',
  version: 0
});
const isAndroidApp = ref(false);
const isCheckingUpdate = ref(false);
const updateCheckStatus = ref('');
const updateCheckMessage = ref('');

watch(() => store.serverUrl, (val) => {
  serverUrlInput.value = val || '';
});

const showMixedContentHint = computed(() => {
  const candidate = serverUrlInput.value.trim() || store.serverUrl;
  return candidate ? hasMixedContentRisk(candidate) : false;
});

const lastSyncedRelative = computed(() => {
  const ts = store.lastServerSyncAt || store.serverState.lastSyncAt;
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor((nowTick.value - ts) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return new Date(ts).toLocaleDateString();
});

const serverBadgeText = computed(() => {
  if (!store.serverUrl) return 'Not Configured';
  switch (store.serverState.status) {
    case 'connected': return 'Connected';
    case 'connecting': return 'Connecting...';
    case 'auth_error': return 'Auth Error';
    default: return 'Not Reachable';
  }
});

const serverBadgeClass = computed(() => {
  if (!store.serverUrl) return 'bg-[#F3F0F7] text-[#49454F] border border-[#CAC4D0]';
  switch (store.serverState.status) {
    case 'connected': return 'bg-emerald-50 text-emerald-900 border border-emerald-300';
    case 'connecting': return 'bg-amber-50 text-amber-900 border border-amber-300';
    case 'auth_error': return 'bg-rose-100 text-rose-900 border border-rose-300';
    default: return 'bg-[#F3F0F7] text-[#49454F] border border-[#CAC4D0]';
  }
});

const serverDotClass = computed(() => {
  if (!store.serverUrl) return 'bg-neutral-400';
  switch (store.serverState.status) {
    case 'connected': return 'bg-emerald-600 animate-pulse';
    case 'connecting': return 'bg-amber-500 animate-ping';
    case 'auth_error': return 'bg-rose-600';
    default: return 'bg-neutral-400';
  }
});

const p2pBadgeText = computed(() => {
  if (!store.p2pEnabled) return 'Disabled';
  if (store.syncState.peerCount > 0) {
    return `${store.syncState.peerCount} ${store.syncState.peerCount === 1 ? 'Peer' : 'Peers'}`;
  }
  if (store.syncState.isRateLimited) return `Cooldown (${store.syncState.rateLimitRemaining}s)`;
  if (store.syncState.syncMode === 'discovering') return 'Discovering...';
  if (store.syncState.syncMode === 'passive_listening') return 'Ready (0 peers)';
  if (store.syncState.signalingState === 'connected') return 'Ready (0 peers)';
  if (!store.usePublicRelay && !store.serverUrl) return 'No Relay';
  return 'Offline';
});

const p2pBadgeClass = computed(() => {
  if (!store.p2pEnabled) return 'bg-[#F3F0F7] text-[#79747E] border border-[#CAC4D0]';
  if (store.syncState.peerCount > 0) return 'bg-[#E8DEF8] text-[#21005D] border border-[#CAC4D0]';
  if (store.syncState.isRateLimited) return 'bg-rose-100 text-rose-900 border border-rose-300';
  if (store.syncState.syncMode === 'discovering') return 'bg-amber-100 text-amber-900 border border-amber-300';
  if (store.syncState.signalingState === 'connected') return 'bg-indigo-50 text-indigo-900 border border-indigo-200';
  return 'bg-[#F3F0F7] text-[#49454F] border border-[#CAC4D0]';
});

const p2pDotClass = computed(() => {
  if (!store.p2pEnabled) return 'bg-neutral-400';
  if (store.syncState.peerCount > 0) return 'bg-emerald-600 animate-pulse';
  if (store.syncState.isRateLimited) return 'bg-rose-500 animate-pulse';
  if (store.syncState.syncMode === 'discovering') return 'bg-amber-500 animate-ping';
  if (store.syncState.signalingState === 'connected') return 'bg-indigo-500';
  return 'bg-neutral-400';
});

const formattedBuildDate = computed(() => {
  if (!appVersion.value.builtAt) return '';
  try {
    const d = new Date(appVersion.value.builtAt);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return appVersion.value.builtAt;
  }
});

let unsubscribeLogger = null;
let relativeTimer = null;

onMounted(() => {
  loadAppVersion();
  window.addEventListener('web-update-status', handleUpdateStatusEvent);

  relativeTimer = setInterval(() => {
    nowTick.value = Date.now();
  }, 15000);

  unsubscribeLogger = syncLogger.onLog((_, allLogs) => {
    logEntries.value = [...allLogs];
    nextTick(() => {
      if (logContainer.value) {
        logContainer.value.scrollTop = logContainer.value.scrollHeight;
      }
    });
  });
  nextTick(() => {
    if (logContainer.value) {
      logContainer.value.scrollTop = logContainer.value.scrollHeight;
    }
  });
});

onUnmounted(() => {
  if (unsubscribeLogger) unsubscribeLogger();
  if (relativeTimer) clearInterval(relativeTimer);
  window.removeEventListener('web-update-status', handleUpdateStatusEvent);
});

const filteredLogs = computed(() => {
  if (activeCategory.value === 'ALL') return logEntries.value;
  return logEntries.value.filter(l => l.category === activeCategory.value);
});

function getCategoryBadgeClass(category) {
  switch (category) {
    case 'SERVER': return 'bg-cyan-900 text-cyan-300';
    case 'SYNC': return 'bg-emerald-900 text-emerald-300';
    case 'SIGNAL': return 'bg-purple-900 text-purple-300';
    case 'WEBRTC': return 'bg-blue-900 text-blue-300';
    case 'STORE': return 'bg-amber-900 text-amber-300';
    default: return 'bg-neutral-800 text-neutral-300';
  }
}

function getLevelTextClass(level) {
  switch (level) {
    case 'error': return 'text-rose-400 font-semibold';
    case 'warn': return 'text-amber-300 font-semibold';
    case 'success': return 'text-emerald-400 font-medium';
    case 'debug': return 'text-neutral-400';
    default: return 'text-neutral-200';
  }
}

function openQrModal(mode) {
  qrModalMode.value = mode;
  isQrModalOpen.value = true;
}

function handleQrPaired(cfg) {
  serverUrlInput.value = cfg.serverUrl || '';
  serverTestResult.value = null;
  syncFeedback.value = '✓ Paired successfully! Syncing...';
  setTimeout(() => (syncFeedback.value = ''), 4000);
}

async function handleTestServer() {
  if (!serverUrlInput.value.trim()) return;
  isTestingServer.value = true;
  serverTestResult.value = null;
  try {
    const res = await testServerConnection(serverUrlInput.value.trim());
    serverTestResult.value = res;
    if (res.normalizedUrl) {
      serverUrlInput.value = res.normalizedUrl;
    }
  } finally {
    isTestingServer.value = false;
  }
}

async function saveServerUrl() {
  const normalized = normalizeServerUrl(serverUrlInput.value);
  serverUrlInput.value = normalized;
  serverTestResult.value = null;
  await store.updateSyncSettings({ serverUrl: normalized });
  syncFeedback.value = normalized ? `✓ Sync server saved (${normalized})` : '✓ Sync server removed';
  setTimeout(() => (syncFeedback.value = ''), 3500);
}

async function applyServerPreset(url) {
  serverUrlInput.value = url;
  await saveServerUrl();
}

async function clearServerUrl() {
  serverUrlInput.value = '';
  serverTestResult.value = null;
  await store.updateSyncSettings({ serverUrl: '' });
}

async function toggleP2p(enabled) {
  await store.updateSyncSettings({ p2pEnabled: enabled });
}

async function togglePublicRelay(enabled) {
  await store.updateSyncSettings({ usePublicRelay: enabled });
}

async function handleManualSync() {
  syncFeedback.value = 'Syncing...';
  const result = await store.syncNow();
  if (result && result.reason === 'no_room') {
    syncFeedback.value = 'Please set a shared phrase to join a room.';
  } else {
    const parts = [];
    if (store.serverUrl) {
      parts.push(result?.serverSynced ? 'Server synced' : 'Server reconnecting');
    }
    if (store.p2pEnabled) {
      parts.push(`P2P peers: ${result?.activePeers || 0}`);
    }
    syncFeedback.value = `✓ ${parts.join(' · ') || 'Sync triggered'}`;
  }
  setTimeout(() => {
    syncFeedback.value = '';
  }, 4000);
}

function copyLogs() {
  const text = logEntries.value
    .map(l => `[${l.time}][${l.category}][${l.level.toUpperCase()}] ${l.message}`)
    .join('\n');

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      copiedText.value = true;
      setTimeout(() => (copiedText.value = false), 2000);
    });
  }
}

function clearLogs() {
  syncLogger.clear();
  logEntries.value = [];
}

function confirmResetPhrase() {
  emit('request-confirm', {
    title: 'Change / Reset Phrase?',
    message: 'Resetting the shared phrase will disconnect this device from the current sync room. You will need to enter a new phrase or scan a QR code to reconnect.',
    confirmText: 'Reset Phrase',
    confirmType: 'danger',
    action: () => store.resetPhrase()
  });
}

function exportJsonBackup() {
  const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(store.lists, null, 2));
  const downloadAnchor = document.createElement('a');
  downloadAnchor.setAttribute('href', dataStr);
  downloadAnchor.setAttribute('download', `simple_lists_backup_${new Date().toISOString().slice(0, 10)}.json`);
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}

function importJsonBackup(e) {
  const file = e.target.files?.[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = (event) => {
    try {
      const parsed = JSON.parse(event.target.result);
      if (Array.isArray(parsed)) {
        store.mergeRemoteState(parsed);
        alert('Data imported successfully!');
      }
    } catch {
      alert('Invalid JSON backup file');
    }
  };
  reader.readAsText(file);
}

async function loadAppVersion() {
  isAndroidApp.value = !!(window.AndroidBridge && typeof window.AndroidBridge.checkForUpdate === 'function');
  try {
    const res = await fetch('./version.json?t=' + Date.now());
    if (res.ok) {
      const data = await res.json();
      appVersion.value = {
        versionName: data.versionName || (data.buildNumber ? `1.0.${data.buildNumber}` : '1.0.0'),
        buildNumber: data.buildNumber || 1,
        gitSha: data.gitSha || '',
        builtAt: data.builtAt || '',
        version: data.version || 0
      };
    }
  } catch (err) {
    console.warn('Failed to load version.json', err);
  }
}

function handleUpdateStatusEvent(event) {
  const detail = event?.detail;
  if (!detail) return;

  if (detail.status === 'checking') {
    isCheckingUpdate.value = true;
    updateCheckStatus.value = 'checking';
    updateCheckMessage.value = 'Checking for updates on GitHub...';
  } else if (detail.status === 'installed') {
    isCheckingUpdate.value = false;
    updateCheckStatus.value = 'installed';
    updateCheckMessage.value = 'New build installed! Tap Reload to apply.';
    loadAppVersion();
  } else if (detail.status === 'up-to-date') {
    isCheckingUpdate.value = false;
    updateCheckStatus.value = 'up-to-date';
    updateCheckMessage.value = 'App is running the latest build.';
  } else if (detail.status === 'error') {
    isCheckingUpdate.value = false;
    updateCheckStatus.value = 'error';
    updateCheckMessage.value = detail.message || 'Update check failed. Verify network connection.';
  }
}

async function handleCheckForUpdates() {
  isCheckingUpdate.value = true;
  updateCheckStatus.value = 'checking';
  updateCheckMessage.value = 'Checking for updates...';

  if (isAndroidApp.value) {
    window.AndroidBridge.checkForUpdate(true);
    setTimeout(() => {
      if (isCheckingUpdate.value) {
        isCheckingUpdate.value = false;
        if (updateCheckStatus.value === 'checking') {
          updateCheckStatus.value = 'error';
          updateCheckMessage.value = 'Update check timed out. Please try again.';
        }
      }
    }, 12000);
  } else {
    try {
      const remoteRes = await fetch('https://wurzelkuchen.github.io/SimpleLists/version.json?t=' + Date.now());
      if (remoteRes.ok) {
        const remoteData = await remoteRes.json();
        const currentVer = appVersion.value.version || 0;
        const currentBuild = appVersion.value.buildNumber || 0;
        if ((remoteData.version && remoteData.version > currentVer) || (remoteData.buildNumber && remoteData.buildNumber > currentBuild)) {
          updateCheckStatus.value = 'installed';
          updateCheckMessage.value = `New version available (v${remoteData.versionName || remoteData.buildNumber})! Reload to update.`;
        } else {
          updateCheckStatus.value = 'up-to-date';
          updateCheckMessage.value = 'App is running the latest build.';
        }
      } else {
        updateCheckStatus.value = 'error';
        updateCheckMessage.value = 'Could not reach update server.';
      }
    } catch {
      updateCheckStatus.value = 'error';
      updateCheckMessage.value = 'Network error checking for updates.';
    } finally {
      isCheckingUpdate.value = false;
    }
  }
}

function reloadApp() {
  if (window.AndroidBridge && typeof window.AndroidBridge.reloadApp === 'function') {
    window.AndroidBridge.reloadApp();
  } else {
    window.location.reload();
  }
}
</script>
