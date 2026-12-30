<template>
  <div class="fixed inset-0 bg-black/60 backdrop-blur-sm z-[60] flex items-center justify-center p-3 sm:p-4 select-none">
    <div class="w-full max-w-md bg-[#FEF7FF] border border-[#CAC4D0] rounded-3xl shadow-2xl p-5 sm:p-6 overflow-hidden flex flex-col max-h-[92vh]">
      <!-- Header -->
      <div class="flex items-center justify-between mb-4 pb-2.5 border-b border-[#E6E0E9]">
        <div class="flex items-center space-x-2.5">
          <div class="w-9 h-9 rounded-2xl bg-[#E8DEF8] text-[#21005D] flex items-center justify-center font-bold shadow-sm">
            <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M3 3h6v6H3V3zm12 0h6v6h-6V3zM3 15h6v6H3v-6zm13 0h2v2h-2v-2zm2 2h3v4h-4v-2m-1-2v4m-2-4h2" />
            </svg>
          </div>
          <div>
            <h3 class="text-base font-extrabold uppercase tracking-tight text-[#1D1B20]">
              {{ activeTab === 'show' ? 'Pair Another Device' : 'Scan Device QR' }}
            </h3>
            <p class="text-[11px] font-semibold text-[#49454F]">
              {{ activeTab === 'show' ? 'Share phrase & sync server in one scan' : 'Import phrase & sync server' }}
            </p>
          </div>
        </div>
        <button
          @click="handleClose"
          class="p-2 rounded-full text-[#49454F] hover:text-[#1D1B20] hover:bg-[#F3F0F7] active:scale-95 transition-all"
        >
          <svg class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <!-- Mode Switcher (only when device already has a phrase configured) -->
      <div v-if="canShowQr" class="grid grid-cols-2 gap-1.5 bg-[#F3F0F7] p-1 rounded-2xl border border-[#CAC4D0]/60 mb-4">
        <button
          type="button"
          @click="switchTab('show')"
          class="py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all"
          :class="activeTab === 'show' ? 'bg-[#6750A4] text-white shadow-sm' : 'text-[#49454F] hover:text-[#1D1B20]'"
        >
          Show QR
        </button>
        <button
          type="button"
          @click="switchTab('scan')"
          class="py-2 rounded-xl text-xs font-bold uppercase tracking-wider transition-all"
          :class="activeTab === 'scan' ? 'bg-[#6750A4] text-white shadow-sm' : 'text-[#49454F] hover:text-[#1D1B20]'"
        >
          Scan QR
        </button>
      </div>

      <!-- Scrollable Body -->
      <div class="flex-1 overflow-y-auto space-y-4 pr-0.5">
        <!-- SHOW QR MODE -->
        <template v-if="activeTab === 'show'">
          <div class="bg-white border border-[#CAC4D0] rounded-2xl p-4 flex flex-col items-center space-y-3 shadow-sm">
            <div v-if="qrDataUrl" class="p-3 bg-white rounded-2xl border-2 border-[#E8DEF8] shadow-inner">
              <img :src="qrDataUrl" alt="Simple Lists Pairing QR Code" class="w-56 h-56 sm:w-60 sm:h-60 object-contain" />
            </div>
            <div v-else class="w-56 h-56 flex items-center justify-center text-xs text-[#79747E]">
              Generating QR code...
            </div>

            <!-- Included Settings Summary -->
            <div class="w-full bg-[#F3F0F7] rounded-xl p-3 space-y-1.5 text-[11px] border border-[#CAC4D0]/60">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold uppercase text-[#79747E] text-[10px]">Phrase</span>
                <span class="font-mono font-bold text-[#1D1B20] truncate">{{ store.maskedPhrase }}</span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold uppercase text-[#79747E] text-[10px]">Sync Server</span>
                <span class="font-mono font-bold text-[#1D1B20] truncate max-w-[200px]">
                  {{ store.serverUrl || 'None (P2P only)' }}
                </span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold uppercase text-[#79747E] text-[10px]">Mode</span>
                <span class="font-semibold text-[#21005D]">
                  {{ modeSummary }}
                </span>
              </div>
            </div>

            <!-- Copy / Share Setup Code fallback -->
            <div class="w-full flex items-center space-x-2">
              <button
                type="button"
                @click="copyPairingCode"
                class="flex-1 py-2.5 px-3 bg-[#E8DEF8] hover:bg-[#D8C8F2] active:scale-[0.99] text-[#21005D] rounded-xl text-xs font-bold uppercase tracking-wider transition-all flex items-center justify-center space-x-1.5"
              >
                <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2" />
                </svg>
                <span>{{ copied ? 'Copied!' : 'Copy Setup Code' }}</span>
              </button>
              <button
                v-if="canNativeShare"
                type="button"
                @click="sharePairingCode"
                class="py-2.5 px-3.5 bg-[#F3F0F7] hover:bg-[#E8DEF8] border border-[#CAC4D0] text-[#1D1B20] rounded-xl text-xs font-bold uppercase tracking-wider transition-all"
              >
                Share
              </button>
            </div>
          </div>

          <p class="text-[11px] text-[#49454F] text-center leading-relaxed px-2">
            🔒 This QR code includes your shared sync phrase. Only scan it with your own devices.
          </p>
        </template>

        <!-- SCAN QR MODE -->
        <template v-else>
          <!-- Confirmation preview after decoding -->
          <div v-if="decodedConfig" class="bg-white border-2 border-emerald-400 rounded-2xl p-4 space-y-3 shadow-sm">
            <div class="flex items-center space-x-2 text-emerald-800">
              <span class="w-6 h-6 rounded-full bg-emerald-100 flex items-center justify-center text-sm font-bold">✓</span>
              <span class="text-xs font-extrabold uppercase tracking-wider">Pairing Code Recognized!</span>
            </div>

            <div class="bg-[#F3F0F7] rounded-xl p-3 space-y-1.5 text-[11px] border border-[#CAC4D0]/60">
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold uppercase text-[#79747E] text-[10px]">Phrase</span>
                <span class="font-mono font-bold text-[#1D1B20]">{{ maskPhrase(decodedConfig.phrase) || '(unchanged)' }}</span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold uppercase text-[#79747E] text-[10px]">Sync Server</span>
                <span class="font-mono font-bold text-[#1D1B20] truncate max-w-[200px]">
                  {{ decodedConfig.serverUrl || 'None (P2P only)' }}
                </span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="font-bold uppercase text-[#79747E] text-[10px]">Direct P2P</span>
                <span class="font-semibold text-[#1D1B20]">
                  {{ decodedConfig.p2pEnabled ? (decodedConfig.usePublicRelay ? 'Enabled (Public Relay)' : 'Enabled (Server Only)') : 'Disabled' }}
                </span>
              </div>
            </div>

            <p class="text-[11px] text-[#49454F] leading-relaxed">
              Existing local lists and remote lists will be merged safely — nothing gets deleted.
            </p>

            <div class="flex items-center space-x-2">
              <button
                type="button"
                @click="resetScan"
                class="px-3.5 py-2.5 bg-[#F3F0F7] hover:bg-[#E8DEF8] border border-[#CAC4D0] text-[#49454F] rounded-xl text-xs font-bold uppercase tracking-wider"
              >
                Scan Again
              </button>
              <button
                type="button"
                @click="applyDecodedConfig"
                class="flex-1 py-2.5 px-4 bg-[#6750A4] hover:bg-[#533f86] active:scale-[0.99] text-white rounded-xl text-xs font-bold uppercase tracking-wider shadow-md"
              >
                Apply & Connect
              </button>
            </div>
          </div>

          <!-- Active Camera Scanner + Fallbacks -->
          <div v-else class="space-y-3">
            <!-- Camera viewport -->
            <div class="relative bg-[#1D1B20] rounded-2xl overflow-hidden border border-[#CAC4D0] aspect-square max-h-72 w-full mx-auto flex items-center justify-center">
              <video
                ref="videoEl"
                playsinline
                muted
                autoplay
                class="w-full h-full object-cover"
                :class="{ 'opacity-0': !cameraActive }"
              ></video>
              <canvas ref="canvasEl" class="hidden"></canvas>

              <!-- Scanner reticle overlay -->
              <div v-if="cameraActive" class="absolute inset-0 pointer-events-none flex items-center justify-center">
                <div class="w-48 h-48 border-2 border-white/80 rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.35)] relative">
                  <div class="absolute -top-0.5 -left-0.5 w-6 h-6 border-t-4 border-l-4 border-[#D0BCFF] rounded-tl-xl"></div>
                  <div class="absolute -top-0.5 -right-0.5 w-6 h-6 border-t-4 border-r-4 border-[#D0BCFF] rounded-tr-xl"></div>
                  <div class="absolute -bottom-0.5 -left-0.5 w-6 h-6 border-b-4 border-l-4 border-[#D0BCFF] rounded-bl-xl"></div>
                  <div class="absolute -bottom-0.5 -right-0.5 w-6 h-6 border-b-4 border-r-4 border-[#D0BCFF] rounded-br-xl"></div>
                </div>
              </div>

              <!-- Camera status / error placeholder -->
              <div v-if="!cameraActive" class="absolute inset-0 flex flex-col items-center justify-center p-5 text-center space-y-2.5 text-neutral-200">
                <svg class="w-9 h-9 text-[#D0BCFF]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                <p class="text-xs font-semibold leading-relaxed">
                  {{ cameraError || 'Starting camera...' }}
                </p>
                <button
                  v-if="cameraError"
                  type="button"
                  @click="startCamera"
                  class="px-3.5 py-1.5 bg-[#6750A4] hover:bg-[#533f86] text-white rounded-xl text-[11px] font-bold uppercase tracking-wider"
                >
                  Retry Camera
                </button>
              </div>
            </div>

            <!-- Scan error banner -->
            <div v-if="scanError" class="bg-rose-50 border border-rose-200 rounded-xl p-2.5 text-[11px] text-rose-800 font-semibold">
              {{ scanError }}
            </div>

            <!-- Scan from Image File fallback -->
            <label class="w-full py-2.5 px-3 bg-white hover:bg-[#F3F0F7] border border-[#CAC4D0] text-[#1D1B20] rounded-xl text-xs font-bold uppercase tracking-wider transition-colors flex items-center justify-center space-x-2 cursor-pointer">
              <svg class="w-4 h-4 text-[#6750A4]" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
              </svg>
              <span>Scan QR from Image</span>
              <input type="file" accept="image/*" @change="handleImageUpload" class="hidden" />
            </label>

            <!-- Paste Setup Code fallback -->
            <div class="bg-white border border-[#CAC4D0] rounded-2xl p-3 space-y-2">
              <label class="block text-[10px] font-bold uppercase tracking-wider text-[#79747E]">
                Or Paste Setup Code
              </label>
              <div class="flex items-center space-x-2">
                <input
                  v-model="pastedCode"
                  type="text"
                  placeholder="simplelists-pair:v1:..."
                  class="flex-1 bg-[#F3F0F7] border border-[#CAC4D0] rounded-xl px-3 py-2 text-xs font-mono text-[#1D1B20] focus:outline-none focus:border-[#6750A4]"
                  @keydown.enter.prevent="handlePasteSubmit"
                />
                <button
                  type="button"
                  @click="handlePasteSubmit"
                  :disabled="!pastedCode.trim()"
                  class="px-3.5 py-2 bg-[#6750A4] hover:bg-[#533f86] disabled:opacity-40 text-white rounded-xl text-xs font-bold uppercase tracking-wider"
                >
                  Read
                </button>
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { useListStore } from '../stores/listStore.js';
import { decodePairingPayload } from '../services/pairing.js';

const props = defineProps({
  initialMode: {
    type: String,
    default: 'show' // 'show' | 'scan'
  }
});

const emit = defineEmits(['close', 'paired']);
const store = useListStore();

const canShowQr = computed(() => !!store.sharedPhrase);
const activeTab = ref(props.initialMode === 'show' && canShowQr.value ? 'show' : 'scan');

const qrDataUrl = ref('');
const copied = ref(false);
const canNativeShare = computed(() =>
  typeof window !== 'undefined' &&
  ((window.AndroidBridge && typeof window.AndroidBridge.shareText === 'function') ||
    typeof navigator?.share === 'function')
);

const modeSummary = computed(() => {
  if (store.serverUrl && store.p2pEnabled) {
    return store.usePublicRelay ? 'Hybrid (Server + P2P)' : 'Private Hybrid (Server + P2P)';
  }
  if (store.serverUrl) return 'Server Only';
  return 'P2P Only';
});

// Scanner state
const videoEl = ref(null);
const canvasEl = ref(null);
const cameraActive = ref(false);
const cameraError = ref('');
const scanError = ref('');
const pastedCode = ref('');
const decodedConfig = ref(null);

let mediaStream = null;
let scanRafId = null;
let lastScanTimestamp = 0;
let barcodeDetector = null;

function maskPhrase(phrase) {
  if (!phrase) return '';
  if (phrase.length <= 4) return '••••';
  return phrase.substring(0, 2) + '••••••••' + phrase.substring(phrase.length - 2);
}

async function generateQr() {
  if (!store.sharedPhrase) return;
  try {
    const code = store.getPairingCode();
    qrDataUrl.value = await QRCode.toDataURL(code, {
      width: 280,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#1D1B20',
        light: '#FFFFFF'
      }
    });
  } catch (err) {
    console.error('QR generation error:', err);
  }
}

function copyPairingCode() {
  const code = store.getPairingCode();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(code).then(() => {
      copied.value = true;
      setTimeout(() => (copied.value = false), 2200);
    }).catch(() => {});
  }
}

function sharePairingCode() {
  const code = store.getPairingCode();
  if (window.AndroidBridge && typeof window.AndroidBridge.shareText === 'function') {
    window.AndroidBridge.shareText('Simple Lists Setup Code', code);
  } else if (navigator.share) {
    navigator.share({ title: 'Simple Lists Setup Code', text: code }).catch(() => {});
  }
}

function stopCamera() {
  if (scanRafId) {
    cancelAnimationFrame(scanRafId);
    scanRafId = null;
  }
  if (mediaStream) {
    for (const track of mediaStream.getTracks()) {
      try { track.stop(); } catch {}
    }
    mediaStream = null;
  }
  if (videoEl.value) {
    videoEl.value.srcObject = null;
  }
  cameraActive.value = false;
}

async function startCamera() {
  stopCamera();
  cameraError.value = '';
  scanError.value = '';

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    cameraError.value = 'Camera not available in this browser. Use "Scan QR from Image" or paste the setup code below.';
    return;
  }

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 720 },
        height: { ideal: 720 }
      },
      audio: false
    });

    await nextTick();
    if (!videoEl.value) {
      stopCamera();
      return;
    }

    videoEl.value.srcObject = mediaStream;
    await videoEl.value.play();
    cameraActive.value = true;

    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
      } catch {
        barcodeDetector = null;
      }
    }

    scanLoop();
  } catch (err) {
    cameraError.value = err?.name === 'NotAllowedError'
      ? 'Camera permission denied. Allow camera access or use image upload / paste below.'
      : `Could not start camera (${err?.message || 'unavailable'}). Use image upload or paste below.`;
  }
}

function handleDecodedRaw(rawText) {
  const result = decodePairingPayload(rawText);
  if (result.ok) {
    stopCamera();
    scanError.value = '';
    decodedConfig.value = result.config;
  } else {
    scanError.value = result.error;
  }
}

async function scanLoop(now = 0) {
  if (!cameraActive.value || !videoEl.value || decodedConfig.value) return;

  // Throttle frame decoding to ~6 FPS to stay snappy & battery-friendly
  if (now - lastScanTimestamp >= 160 && videoEl.value.readyState >= 2) {
    lastScanTimestamp = now;
    try {
      if (barcodeDetector) {
        const codes = await barcodeDetector.detect(videoEl.value);
        if (codes && codes.length > 0 && codes[0].rawValue) {
          handleDecodedRaw(codes[0].rawValue);
          return;
        }
      } else if (canvasEl.value) {
        const vw = videoEl.value.videoWidth;
        const vh = videoEl.value.videoHeight;
        if (vw > 0 && vh > 0) {
          const canvas = canvasEl.value;
          canvas.width = vw;
          canvas.height = vh;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(videoEl.value, 0, 0, vw, vh);
          const imageData = ctx.getImageData(0, 0, vw, vh);
          const qr = jsQR(imageData.data, vw, vh, { inversionAttempts: 'dontInvert' });
          if (qr && qr.data) {
            handleDecodedRaw(qr.data);
            return;
          }
        }
      }
    } catch {
      // Ignore single-frame decode errors and keep scanning
    }
  }

  scanRafId = requestAnimationFrame(scanLoop);
}

function handleImageUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  scanError.value = '';

  const img = new Image();
  const objectUrl = URL.createObjectURL(file);
  img.onload = () => {
    URL.revokeObjectURL(objectUrl);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const qr = jsQR(imageData.data, canvas.width, canvas.height);
      if (qr && qr.data) {
        handleDecodedRaw(qr.data);
      } else {
        scanError.value = 'No QR code found in that image.';
      }
    } catch (err) {
      scanError.value = `Could not scan image: ${err.message}`;
    }
  };
  img.onerror = () => {
    URL.revokeObjectURL(objectUrl);
    scanError.value = 'Could not load selected image.';
  };
  img.src = objectUrl;
  e.target.value = '';
}

function handlePasteSubmit() {
  if (!pastedCode.value.trim()) return;
  handleDecodedRaw(pastedCode.value.trim());
}

function resetScan() {
  decodedConfig.value = null;
  scanError.value = '';
  pastedCode.value = '';
  startCamera();
}

async function applyDecodedConfig() {
  if (!decodedConfig.value) return;
  await store.applyPairingConfig(decodedConfig.value);
  emit('paired', decodedConfig.value);
  handleClose();
}

function switchTab(tab) {
  if (activeTab.value === tab) return;
  activeTab.value = tab;
}

function handleClose() {
  stopCamera();
  emit('close');
}

watch(activeTab, async (tab) => {
  if (tab === 'show') {
    stopCamera();
    await generateQr();
  } else {
    decodedConfig.value = null;
    scanError.value = '';
    await nextTick();
    startCamera();
  }
});

onMounted(async () => {
  if (activeTab.value === 'show') {
    await generateQr();
  } else {
    await nextTick();
    startCamera();
  }
});

onUnmounted(() => {
  stopCamera();
});
</script>
