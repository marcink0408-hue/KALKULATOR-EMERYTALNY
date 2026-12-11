import type { VariantEntry } from '../../types';

export function variantSummary(entry: VariantEntry): string {
  if (!entry) return 'Wariant';
  const s = entry.summary || {};
  const parts: string[] = [];
  if (s.finalNom != null) parts.push('Ko\u0144cowy nominal: ' + Number(s.finalNom).toLocaleString('pl-PL') + ' z\u0142');
  if (s.monthlyPrivateReal != null) parts.push('Prywatna emerytura: ' + Number(s.monthlyPrivateReal).toFixed(2) + ' z\u0142/m-c');
  if (s.totalPension != null) parts.push('Całkowita emerytura: ' + Number(s.totalPension).toFixed(2) + ' z\u0142/m-c');
  return parts.join(' \u00b7 ');
}

export function recordUrl(module: string, id: string): string {
  const path = MODULE_URLS[module] || '#profiles';
  return `${APP_URL}${path}#${id}`;
}

export function isTrustedSource(event: MessageEvent | null): boolean {
  if (!event || event.origin !== PORTAL_ORIGIN) return false;
  if (!event.source) return false;
  return true;
}

export function makeResponse(requestId: string, success: boolean, data: any, error: string | null) {
  return {
    type: 'KALKULATOR_EMERYTALNY_INTEGRATION_RESPONSE',
    requestId,
    success,
    data,
    error,
    timestamp: new Date().toISOString(),
  };
}

export function sendResponse(source: MessageEventSource | null, response: any) {
  if (!source) return;
  try {
    (source as Window).postMessage(response, PORTAL_ORIGIN);
  } catch {
    /* ignore */
  }
}

const APP_URL = 'https://marcink0408-hue.github.io/KALKULATOR-EMERYTALNY/';
const PORTAL_ORIGIN = 'https://marcink0408-hue.github.io';
const MODULE_URLS: Record<string, string> = {
  kalkulator_emerytalny_warianty: '#profiles',
};