// setProgressView.js – Reiter "Sets" in "Meine Sammlung":
//   #sammlung/sets         → Übersicht: Fortschritt pro Set
//   #sammlung/sets/<Code>  → ein Set als Sammelordner (12 Karten pro Seite) oder als Liste
// Daten kommen nur über storage.js, Rechnen nur über logic/.

import { getAllCards, getAllPrintings, getCollection } from '../storage.js';
import { buildSearchEntries } from '../logic/filter.js';
import { quantitiesByPrinting } from '../logic/stats.js';
import {
  listSets, cardsOfSet, progressOfSet, setProgress, percent,
  ownedInSet, displayPrinting, sortSetCards, pageOf, filterSetCards,
} from '../logic/sets.js';
import { imageUrl } from '../cardImages.js';
import { make, renderCardItem, renderPrintingPanel } from './cardList.js';
import { fillSelect } from './ui.js';
import { openImageViewer } from './imageViewer.js';

const BINDER_PAGE_SIZE = 12;   // 3 × 4 Fächer wie eine Sammelordner-Seite
const LIST_PAGE_SIZE = 100;    // Liste: so viele Karten auf einmal, dann "Weitere anzeigen"
const SWIPE_MIN_PX = 50;       // so weit muss man waagerecht wischen, damit umgeblättert wird

let entries = [];             // alle Karten (aufbereitet)
let quantities = new Map();   // printing_id → Anzahl
let cardDataDirty = true;     // Kartendaten noch nie geladen oder neu importiert
let collectionDirty = true;   // Sammlung von außen geändert
const setCardsCache = new Map();   // Set-Code → cardsOfSet(); hängt nur an den Kartendaten

let currentSetCode = null;    // null = Übersicht
let isVisible = false;
let loadToken = 0;            // verhindert, dass eine ältere, langsamere Ladung eine neuere überschreibt
let activeTab = 'binder';     // 'binder' (Ordner) oder 'list'
let binderSort = 'name';      // Sortierung im Ordner: 'name', 'rarity', 'element'
const binderPages = new Map();   // Set-Code → aufgeschlagene Seite (ab 0), bleibt beim Wechseln erhalten
let listExpandedId = null;    // Liste: aufgeklappte Karte
let listLimit = LIST_PAGE_SIZE;
let lastSetCode = null;       // zuletzt geöffnetes Set (bei einem anderen Set die Liste zurücksetzen)

const el = (id) => document.getElementById(id);
const formatNumber = (n) => n.toLocaleString('de-DE');
const rarityLabel = (rarity) => rarity ?? 'Ohne';   // Avatare usw. haben keine Seltenheit

// ===== Daten =====

async function ensureData() {
  if (cardDataDirty) {
    const [cards, printings] = await Promise.all([getAllCards(), getAllPrintings()]);
    entries = buildSearchEntries(cards, printings);
    setCardsCache.clear();
    cardDataDirty = false;
  }
  if (collectionDirty) {
    quantities = quantitiesByPrinting(await getCollection());
    collectionDirty = false;
  }
}

function getSetCards(code) {
  if (!setCardsCache.has(code)) setCardsCache.set(code, cardsOfSet(entries, code));
  return setCardsCache.get(code);
}

// Lädt (falls nötig) und zeigt den aktuellen Zustand an.
async function refresh() {
  const token = ++loadToken;
  const statusEl = el(currentSetCode ? 'set-detail-status' : 'set-overview-status');
  showStatus(statusEl, 'Wird geladen …');
  try {
    await ensureData();
    if (token !== loadToken) return;   // inzwischen wurde neu geladen
    if (currentSetCode) renderDetail();
    else renderOverview();
  } catch (error) {
    console.error('Set-Fortschritt konnte nicht geladen werden:', error);
    showStatus(statusEl, `Fehler beim Laden: ${error.message}`, 'error');
  }
}

function showStatus(statusEl, text, type = '') {
  statusEl.classList.toggle('error', type === 'error');
  statusEl.textContent = text;
}

// ===== Übersicht: alle Sets =====

function renderOverview() {
  const list = el('set-list');
  const statusEl = el('set-overview-status');
  if (entries.length === 0) {
    list.replaceChildren();
    showStatus(statusEl, 'Keine Kartendaten vorhanden. Lade sie in den Optionen.');
    return;
  }
  showStatus(statusEl, '');
  list.replaceChildren(...setProgress(entries, quantities).map(renderSetTile));
}

// Eine Kachel: Name, Prozent, Balken, "127 / 407 Karten", Aufschlüsselung nach Seltenheit.
function renderSetTile(set) {
  const item = make('li');
  const link = make('a', 'set-tile');
  link.href = `#sammlung/sets/${encodeURIComponent(set.code)}`;

  const head = make('div', 'set-tile-head');
  head.append(make('span', 'set-tile-name', set.name), make('span', 'set-tile-percent', `${percent(set.owned, set.total)} %`));

  link.append(
    head,
    renderProgress(set.owned, set.total, `Fortschritt ${set.name}`),
    make('div', 'set-tile-count', `${formatNumber(set.owned)} / ${formatNumber(set.total)} Karten`),
    make('div', 'set-tile-rarities', set.rarities
      .map((r) => `${rarityLabel(r.rarity)} ${formatNumber(r.owned)}/${formatNumber(r.total)}`)
      .join(' · ')),
  );
  item.append(link);
  return item;
}

// Fortschrittsbalken: das eingebaute HTML-Element <progress> (Screenreader lesen den Wert vor)
function renderProgress(owned, total, label) {
  const bar = make('progress', 'set-progress');
  bar.max = Math.max(total, 1);
  bar.value = owned;
  bar.setAttribute('aria-label', label);
  return bar;
}

// ===== Ein Set =====

function renderDetail() {
  const set = listSets(entries).find((s) => s.code === currentSetCode);
  const statusEl = el('set-detail-status');
  if (!set) {
    el('set-detail-name').textContent = 'Set nicht gefunden';
    el('set-detail-summary').textContent = '';
    el('set-detail-content').hidden = true;
    showStatus(statusEl, entries.length === 0
      ? 'Keine Kartendaten vorhanden. Lade sie in den Optionen.'
      : 'Dieses Set gibt es in den Kartendaten nicht.');
    return;
  }

  showStatus(statusEl, '');
  el('set-detail-name').textContent = set.name;
  el('set-detail-content').hidden = false;
  renderDetailSummary();
  showTab(activeTab);
}

// Kopf des Sets: "127 / 407 Karten · 31 %" und Balken. Wird nach jeder Änderung neu berechnet.
function renderDetailSummary() {
  const { owned, total } = progressOfSet(getSetCards(currentSetCode), quantities);
  el('set-detail-summary').textContent =
    `${formatNumber(owned)} / ${formatNumber(total)} Karten · ${percent(owned, total)} %`;
  const bar = el('set-detail-progress');
  bar.max = Math.max(total, 1);
  bar.value = owned;
}

// Reiter "Ordner" / "Liste" umschalten
function showTab(tab) {
  activeTab = tab;
  for (const button of document.querySelectorAll('#set-detail .tab')) {
    const selected = button.dataset.tab === tab;
    button.setAttribute('aria-selected', String(selected));
    el(button.getAttribute('aria-controls')).hidden = !selected;
  }
  if (tab === 'binder') renderBinder();
  else renderList();
}

// ===== Liste =====

// Karten des Sets als Liste mit Filtern ("Fehlt mir" / "Habe ich" / "Alle", Seltenheit) und −/+.
function renderList() {
  const setCards = getSetCards(currentSetCode);

  // Seltenheiten des Sets aus den Daten; Karten ohne Seltenheit (Avatare …) als "Ohne Seltenheit"
  const { rarities } = progressOfSet(setCards, quantities);
  fillSelect(el('set-list-rarity'), 'Alle Seltenheiten', rarities.map((r) => ({
    value: r.rarity ?? 'none',
    label: r.rarity ?? 'Ohne Seltenheit',
  })));

  const show = el('set-list-show').value;
  const rarity = el('set-list-rarity').value;
  const results = filterSetCards(setCards, quantities, { show, rarity });
  const shown = results.slice(0, listLimit);

  el('set-list-results').replaceChildren(...shown.map((setCard) => renderCardItem(setCard, {
    quantities,
    isExpanded: setCard.card.id === listExpandedId,
    onToggle: () => {
      listExpandedId = setCard.card.id === listExpandedId ? null : setCard.card.id;
      renderList();
    },
    source: 'sets',
    onChange: renderDetailSummary,   // Fortschritt oben sofort mitzählen
  })));

  showStatus(el('set-list-status'), results.length > 0 ? '' : emptyListText(show, rarity));

  const remaining = results.length - shown.length;
  el('set-list-more').hidden = remaining <= 0;
  el('set-list-more').textContent = `Weitere anzeigen (${formatNumber(remaining)} übrig)`;
}

// Hinweis, wenn der Filter nichts findet
function emptyListText(show, rarity) {
  const filterNote = rarity ? ' (mit dieser Seltenheit)' : '';
  if (show === 'missing') return `Glückwunsch: Dir fehlt keine Karte aus diesem Set${filterNote}.`;
  if (show === 'owned') return `Du hast noch keine Karte aus diesem Set${filterNote}.`;
  return 'Keine Karten gefunden.';
}

// ===== Sammelordner =====

function sortedSetCards() {
  return sortSetCards(getSetCards(currentSetCode), binderSort);
}

// Zeigt die aufgeschlagene Seite: 12 Fächer, Seitenzahl, Blätter-Buttons.
function renderBinder() {
  const sorted = sortedSetCards();
  const { items, page, pageCount } = pageOf(sorted, binderPages.get(currentSetCode) ?? 0, BINDER_PAGE_SIZE);
  binderPages.set(currentSetCode, page);   // pageOf() holt ungültige Seiten in den gültigen Bereich

  el('binder-grid').replaceChildren(...items.map(renderBinderSlot));
  el('binder-page-label').textContent = `Seite ${page + 1} / ${pageCount}`;
  el('binder-prev').disabled = page === 0;
  el('binder-next').disabled = page >= pageCount - 1;

  prefetchPage(sorted, page + 1);
}

// Ein Fach: Kartenbild (blass, wenn es mir fehlt) und "×2", wenn ich mehrere habe.
function renderBinderSlot(setCard) {
  const name = setCard.card.name;
  const owned = ownedInSet(setCard, quantities);
  const slot = make('button', owned > 0 ? 'binder-slot' : 'binder-slot is-missing');
  slot.type = 'button';
  slot.setAttribute('aria-label', owned > 0 ? `${name}: ${owned} in meiner Sammlung` : `${name}: fehlt mir`);

  // Ersatz, wenn es kein Bild gibt oder es nicht lädt (z. B. offline und nie angesehen)
  const placeholder = () => make('span', 'binder-placeholder', name);
  const url = imageUrl(displayPrinting(setCard, quantities), 'small');
  if (url) {
    const img = document.createElement('img');
    img.crossOrigin = 'anonymous';   // für den Offline-Speicher, siehe cardList.js
    img.decoding = 'async';
    img.alt = '';
    img.addEventListener('error', () => img.replaceWith(placeholder()));
    img.src = url;
    slot.append(img);
  } else {
    slot.append(placeholder());
  }

  if (owned > 1) slot.append(make('span', 'binder-count', `×${owned}`));
  slot.addEventListener('click', () => openBinderCard(setCard));
  return slot;
}

// Lädt die Bilder der nächsten Seite schon vorab, damit das Umblättern flüssig ist
// (je ca. 10 KB; der Service Worker speichert sie gleich für offline).
function prefetchPage(sorted, page) {
  const next = pageOf(sorted, page, BINDER_PAGE_SIZE);
  if (next.page !== page) return;   // es gibt keine nächste Seite
  for (const setCard of next.items) {
    const url = imageUrl(displayPrinting(setCard, quantities), 'small');
    if (url) {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = url;
    }
  }
}

function turnPage(delta) {
  binderPages.set(currentSetCode, (binderPages.get(currentSetCode) ?? 0) + delta);
  renderBinder();
}

// Antippen eines Fachs: Großansicht mit den Drucken dieses Sets und −/+,
// damit man beim Durchblättern fehlende Karten gleich eintragen kann.
function openBinderCard(setCard) {
  const printing = displayPrinting(setCard, quantities);
  const setName = setCard.sets[0]?.name ?? '';
  openImageViewer({
    smallUrl: imageUrl(printing, 'small'),
    largeUrl: imageUrl(printing, 'large'),
    caption: `${setCard.card.name} – ${setName}`,
    controls: renderPrintingPanel(setCard, {
      quantities,
      source: 'sets',
      // Nach jeder Änderung Ordnerseite und Fortschritt im Hintergrund neu zeichnen
      onChange: () => {
        renderDetailSummary();
        renderBinder();
      },
    }),
  });
}

// Wischen nach links/rechts blättert um. Pointer-Events funktionieren für Finger und Maus.
function initSwipe(grid) {
  let start = null;
  let swiped = false;

  grid.addEventListener('pointerdown', (event) => {
    start = { x: event.clientX, y: event.clientY };
  });
  grid.addEventListener('pointercancel', () => {
    start = null;
  });
  grid.addEventListener('pointerup', (event) => {
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    start = null;
    // Nur deutlich waagerechte Bewegungen zählen; senkrecht ist Scrollen
    if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const delta = dx < 0 ? 1 : -1;   // nach links wischen = nächste Seite
    const page = binderPages.get(currentSetCode) ?? 0;
    if (page + delta < 0 || el(delta > 0 ? 'binder-next' : 'binder-prev').disabled) return;
    swiped = true;
    setTimeout(() => { swiped = false; }, 100);
    turnPage(delta);
  });
  // Nach einem Wischen kein "Antippen" auslösen (Capture-Phase: läuft vor den Fächern)
  grid.addEventListener('click', (event) => {
    if (swiped) {
      event.stopPropagation();
      event.preventDefault();
    }
  }, true);
}

// ===== Start und Anzeigen =====

// Von collectionView.js aufgerufen, wenn der Reiter "Sets" sichtbar wird.
//   setCode = Set aus der Adresse oder null für die Übersicht
export function showSetProgressView(setCode) {
  isVisible = true;
  currentSetCode = setCode || null;
  // Anderes Set als zuletzt: Liste wieder von vorn und zugeklappt
  if (currentSetCode && currentSetCode !== lastSetCode) {
    lastSetCode = currentSetCode;
    listExpandedId = null;
    listLimit = LIST_PAGE_SIZE;
  }
  el('set-overview').hidden = Boolean(currentSetCode);
  el('set-detail').hidden = !currentSetCode;
  // Im einzelnen Set die Reiter "Karten | Sets" ausblenden (Platz für den Ordner; "← Sets" führt zurück)
  document.querySelector('#view-sammlung > .tabs').hidden = Boolean(currentSetCode);
  if (currentSetCode) window.scrollTo(0, 0);
  refresh();
}

export function hideSetProgressView() {
  isVisible = false;
  el('set-overview').hidden = true;
  el('set-detail').hidden = true;
  document.querySelector('#view-sammlung > .tabs').hidden = false;
}

export function initSetProgressView() {
  for (const button of document.querySelectorAll('#set-detail .tab')) {
    button.addEventListener('click', () => showTab(button.dataset.tab));
  }

  // Sammelordner: Blättern per Button und Wischen, Sortierung
  el('binder-prev').addEventListener('click', () => turnPage(-1));
  el('binder-next').addEventListener('click', () => turnPage(+1));
  initSwipe(el('binder-grid'));
  // Liste: Filter und "Weitere anzeigen"
  for (const id of ['set-list-show', 'set-list-rarity']) {
    el(id).addEventListener('change', () => {
      listLimit = LIST_PAGE_SIZE;
      renderList();
    });
  }
  el('set-list-more').addEventListener('click', () => {
    listLimit += LIST_PAGE_SIZE;
    renderList();
  });

  el('binder-sort').addEventListener('change', (event) => {
    binderSort = event.target.value;
    binderPages.set(currentSetCode, 0);   // neue Reihenfolge → vorne anfangen
    renderBinder();
  });

  window.addEventListener('carddata-changed', () => {
    cardDataDirty = true;
  });

  // Sammlung von außen geändert (Suche, Sammlung, Abgleich …) → neu laden, sobald nötig.
  // Eigene Änderungen (source 'sets') sind schon in "quantities" eingetragen.
  window.addEventListener('collection-changed', (event) => {
    if (event.detail?.source === 'sets') return;
    collectionDirty = true;
    if (isVisible && !el('view-sammlung').hidden) refresh();
  });
}
