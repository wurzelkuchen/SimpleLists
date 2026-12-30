import { normalizeServerUrl } from './serverSync.js';

const PAIRING_PREFIX = 'simplelists-pair:v1:';

function utf8ToBase64Url(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUtf8(b64) {
  const padded = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encode sync configuration into a compact QR-safe pairing string.
 * Contains shared phrase, optional sync server URL, and hybrid mode flags.
 */
export function encodePairingPayload({ phrase, serverUrl = '', p2pEnabled = true, usePublicRelay = true }) {
  const payload = {
    v: 1,
    p: (phrase || '').trim(),
    s: normalizeServerUrl(serverUrl),
    p2p: p2pEnabled ? 1 : 0,
    pub: usePublicRelay ? 1 : 0
  };
  return PAIRING_PREFIX + utf8ToBase64Url(JSON.stringify(payload));
}

/**
 * Parse a QR code / pasted pairing string (or raw JSON fallback).
 * Returns { ok: true, config: { phrase, serverUrl, p2pEnabled, usePublicRelay } }
 * or { ok: false, error: string }.
 */
export function decodePairingPayload(rawText) {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Empty pairing code' };
  }

  let jsonStr = '';
  try {
    if (trimmed.startsWith(PAIRING_PREFIX)) {
      jsonStr = base64UrlToUtf8(trimmed.slice(PAIRING_PREFIX.length));
    } else if (trimmed.includes('#pair=')) {
      const part = trimmed.split('#pair=')[1].split('&')[0];
      jsonStr = base64UrlToUtf8(decodeURIComponent(part));
    } else if (trimmed.startsWith('{')) {
      jsonStr = trimmed;
    } else {
      return { ok: false, error: 'Not a valid Simple Lists pairing QR code' };
    }

    const parsed = JSON.parse(jsonStr);
    const phrase = typeof parsed.p === 'string' ? parsed.p.trim() : (typeof parsed.phrase === 'string' ? parsed.phrase.trim() : '');
    const serverUrl = normalizeServerUrl(typeof parsed.s === 'string' ? parsed.s : (typeof parsed.serverUrl === 'string' ? parsed.serverUrl : ''));

    if (!phrase && !serverUrl) {
      return { ok: false, error: 'Pairing code contains neither a phrase nor a server URL' };
    }

    return {
      ok: true,
      config: {
        phrase,
        serverUrl,
        p2pEnabled: parsed.p2p !== undefined ? !!parsed.p2p : true,
        usePublicRelay: parsed.pub !== undefined ? !!parsed.pub : true
      }
    };
  } catch (err) {
    return { ok: false, error: `Could not read pairing code: ${err.message}` };
  }
}
