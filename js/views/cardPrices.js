// cardPrices.js – Zwischenspeicher der Kartenpreise für die Oberfläche.
// Die Preise werden einmal aus storage.js geladen; danach können alle Ansichten sie
// ohne Wartezeit abfragen (getPriceOf). Wie die Preise zugeordnet werden, steht in logic/prices.js.
//
// Signale:
//   'prices-changed' (von außen: Knopf „Preise laden“) → Zwischenspeicher neu laden
//   'prices-updated' (von hier) → Zwischenspeicher ist neu, Listen neu zeichnen

import { getPrices } from '../storage.js';
import { displayPrice } from '../logic/prices.js';

let priceMap = new Map();   // printing_id → { trend, low, avg30 }
let priceDate = null;       // Stand bei Cardmarket (ISO-Text) oder null
let loading = null;

// Lädt die Preise (nur einmal, außer force = true) und meldet 'prices-updated'.
export function loadPrices(force = false) {
  if (loading && !force) return loading;
  loading = getPrices()
    .then((prices) => {
      priceMap = prices?.byPrinting ?? new Map();
      priceDate = prices?.date ?? null;
      window.dispatchEvent(new CustomEvent('prices-updated'));
    })
    .catch((error) => {
      // Keine stillen Fehler: in der Konsole melden; die App läuft ohne Preise weiter
      console.error('Preise konnten nicht geladen werden:', error);
      loading = null;
    });
  return loading;
}

window.addEventListener('prices-changed', () => loadPrices(true));

// Angezeigter Preis eines Drucks in Euro (Trend) oder null
export const getPriceOf = (printingId) => displayPrice(priceMap.get(printingId));

// Stand der Preise als Text, z. B. "18.12.2026", oder null
export const priceDateText = () => (priceDate ? new Date(priceDate).toLocaleDateString('de-DE') : null);
