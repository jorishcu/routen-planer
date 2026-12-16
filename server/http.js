// Netzwerkabrufe mit Zeitlimit, kurzem Zwischenspeicher und Proxy-Unterstützung.
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';

if (process.env.HTTPS_PROXY || process.env.https_proxy) {
  // Node.js nutzt einen gesetzten Proxy nicht von selbst.
  setGlobalDispatcher(new EnvHttpProxyAgent());
}

const cache = new Map();

export class SourceError extends Error {
  constructor(message, { status, url } = {}) {
    super(message);
    this.name = 'SourceError';
    this.status = status;
    this.url = url;
  }
}

/** Entfernt API-Schlüssel aus einer Adresse, bevor sie irgendwo angezeigt wird. */
export function redactUrl(url) {
  return String(url).replace(/([?&]key=)[^&]+/gi, '$1***');
}

/**
 * Lädt eine Adresse und gibt JSON (oder Text) zurück.
 * @param {string} url
 * @param {object} [opts]
 * @param {number} [opts.timeoutMs]
 * @param {number} [opts.cacheMs]  wie lange eine Antwort wiederverwendet wird
 * @param {'json'|'text'} [opts.as]
 */
export async function fetchData(url, { timeoutMs = 20000, cacheMs = 0, as = 'json', headers = {} } = {}) {
  const now = Date.now();
  if (cacheMs > 0) {
    const hit = cache.get(url);
    if (hit && hit.expires > now) return hit.value;
  }
  let res;
  try {
    res = await fetch(url, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'User-Agent': 'routen-planer/0.1 (Pendel-Check)', Accept: 'application/json, */*', ...headers },
    });
  } catch (err) {
    const reason = err.name === 'TimeoutError' ? `keine Antwort nach ${timeoutMs / 1000} s` : err.cause?.code || err.message;
    throw new SourceError(`Nicht erreichbar (${reason})`, { url: redactUrl(url) });
  }
  const body = await res.text();
  if (!res.ok) {
    throw new SourceError(`Fehler ${res.status}: ${body.slice(0, 200).replace(/\s+/g, ' ')}`, {
      status: res.status,
      url: redactUrl(url),
    });
  }
  let value = body;
  if (as === 'json') {
    try {
      value = JSON.parse(body);
    } catch {
      throw new SourceError(`Antwort ist kein JSON: ${body.slice(0, 200).replace(/\s+/g, ' ')}`, {
        url: redactUrl(url),
      });
    }
  }
  if (cacheMs > 0) {
    cache.set(url, { value, expires: now + cacheMs });
    if (cache.size > 200) cache.delete(cache.keys().next().value);
  }
  return value;
}

export function clearCache() {
  cache.clear();
}
