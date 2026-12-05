// cardImport.js – holt die Kartendaten von der offiziellen Sorcery-API
// und wandelt sie in unser eigenes Format um.
//
// Nur diese Datei kennt das Format der API. Ändert der Verlag die Felder
// ("Expect changes" laut API-Doku), muss nur convertApiData() angepasst werden.

import { saveCardData } from './storage.js';

const API_URL = 'https://api.sorcerytcg.com/api/cards';
const TIMEOUT_MS = 30000; // nach 30 Sekunden ohne Antwort abbrechen

// ===== 1. Daten aus dem Internet holen =====

// Liefert die Rohdaten der API (Liste von Karten) oder wirft einen Fehler
// mit einer verständlichen deutschen Meldung.
async function fetchApiCards() {
  if (navigator.onLine === false) {
    throw new Error('Keine Internetverbindung.');
  }

  let response;
  try {
    response = await fetch(API_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    if (error.name === 'TimeoutError') {
      throw new Error('Der Server hat nicht rechtzeitig geantwortet. Bitte später erneut versuchen.', { cause: error });
    }
    // fetch() scheitert z. B. bei fehlender Verbindung oder wenn der Server nicht erreichbar ist
    throw new Error('Der Kartenserver ist nicht erreichbar. Besteht eine Internetverbindung?', { cause: error });
  }

  if (response.status === 429) {
    // 429 = "Too Many Requests": Rate-Limit der API (30 Abrufe pro Minute) überschritten
    throw new Error('Zu viele Anfragen an den Kartenserver. Bitte in einer Minute erneut versuchen.');
  }
  if (!response.ok) {
    throw new Error(`Der Kartenserver meldet einen Fehler (HTTP ${response.status}).`);
  }

  try {
    return await response.json();
  } catch (error) {
    throw new Error('Die Antwort des Kartenservers ist kein gültiges JSON.', { cause: error });
  }
}

// ===== 2. In unser Format umwandeln (reine Funktion) =====

// Spielwerte einer Kartenseite. Wird auch für die Rückseite doppelseitiger Karten genutzt.
function convertEngine(engine) {
  return {
    type: engine.type ?? null,           // Avatar, Minion, Magic, Aura, Artifact, Site
    category: engine.category ?? null,   // Avatar, Spell, Site, Token
    rarity: engine.rarity ?? null,       // Ordinary, Exceptional, Elite, Unique (Avatare meist null)
    cost: engine.cost ?? null,
    attack: engine.attack ?? null,
    defense: engine.defense ?? null,
    life: engine.life ?? null,
    // Schwellenwerte: wie viele Symbole des jeweiligen Elements man zum Ausspielen braucht
    thresholds: {
      air: engine.air ?? 0,
      earth: engine.earth ?? 0,
      fire: engine.fire ?? 0,
      water: engine.water ?? 0,
    },
    elements: engine.elements ?? [],     // z. B. ["Fire"], ["Air","Water"] oder ["None"]
    subtypes: engine.subtypes ?? [],
    keywords: engine.keywords ?? [],
    rules: engine.rules ?? '',
  };
}

// Manche Karten gibt es im selben Set mehrfach mit verschiedenen Bildern (z. B. die Spielmarke "Frog"
// in blau, grün, rot). Das steht nur im Slug des Drucks: "001-frog_blue-bt-s" bei Karten-Slug "frog".
// Aufbau des Slugs: Set-Code - Name/Variante - Produkt-Kürzel - Finish-Kürzel.
// Liefert z. B. "blue", oder null, wenn es keine besondere Variante ist.
function variantFromSlug(printingSlug, cardSlug) {
  const parts = printingSlug?.split('-');
  if (!parts || parts.length < 4 || !cardSlug) return null;
  const namePart = parts.slice(1, -2).join('-');
  if (!namePart.startsWith(`${cardSlug}_`)) return null;
  return namePart.slice(cardSlug.length + 1).replace(/_/g, ' ');
}

function convertPrinting(apiPrinting, apiCard) {
  const meta = apiPrinting.meta ?? {};
  return {
    id: apiPrinting.id,
    card_id: apiCard.id,
    slug: apiPrinting.slug ?? null,
    variant: variantFromSlug(apiPrinting.slug, apiCard.slug),   // meist null
    set_code: apiPrinting.set?.code ?? null,   // z. B. "001"; taugt auch zum Sortieren der Sets
    set_name: apiPrinting.set?.name ?? null,   // z. B. "Alpha"
    finish: meta.finish ?? null,               // Standard, Foil, Rainbow
    product: meta.product ?? null,             // z. B. Booster, PreconstructedDeck
    artist: meta.artist?.name ?? null,
    typeline: meta.typeline ?? null,
    flavor: meta.flavor ?? null,
    printed_at: apiPrinting.printedAt ?? null,
    // Rückseite doppelseitiger Drucke (selten)
    back: meta.back
      ? { typeline: meta.back.typeline ?? null, artist: meta.back.artist?.name ?? null }
      : null,
  };
}

// Wandelt die Rohdaten der API in { cards, printings, skipped } um.
// Einträge ohne ID oder Name werden übersprungen und in "skipped" gezählt.
export function convertApiData(apiCards) {
  if (!Array.isArray(apiCards)) {
    throw new Error('Die Kartendaten haben ein unerwartetes Format (keine Liste). Hat sich die API geändert?');
  }

  const cards = [];
  const printings = [];
  let skipped = 0;

  for (const apiCard of apiCards) {
    if (!apiCard?.id || !apiCard.name || !apiCard.engine) {
      skipped++;
      continue;
    }

    cards.push({
      id: apiCard.id,
      name: apiCard.name,
      slug: apiCard.slug ?? null,
      ...convertEngine(apiCard.engine),
      back: apiCard.engine.back ? convertEngine(apiCard.engine.back) : null,
    });

    for (const apiPrinting of apiCard.printings ?? []) {
      if (!apiPrinting?.id) {
        skipped++;
        continue;
      }
      printings.push(convertPrinting(apiPrinting, apiCard));
    }
  }

  if (cards.length === 0) {
    throw new Error('In den Kartendaten wurde keine gültige Karte gefunden. Hat sich die API geändert?');
  }

  return { cards, printings, skipped };
}

// ===== 3. Alles zusammen =====

// Holt, wandelt um und speichert. Liefert eine Zusammenfassung für die Anzeige.
// Bei einem Fehler bleiben die bisher gespeicherten Kartendaten unverändert.
export async function importCardData() {
  const apiCards = await fetchApiCards();
  const { cards, printings, skipped } = convertApiData(apiCards);
  await saveCardData(cards, printings);
  return { cardCount: cards.length, printingCount: printings.length, skipped };
}
