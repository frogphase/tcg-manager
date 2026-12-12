// setProgressView.js – Reiter "Sets" in "Meine Sammlung":
//   #sammlung/sets         → Übersicht: Fortschritt pro Set
//   #sammlung/sets/<Code>  → ein Set als Sammelordner (12 Karten pro Seite) oder als Liste
// Daten kommen nur über storage.js, Rechnen nur über logic/.

import { getAllCards, getAllPrintings, getCollection } from '../storage.js';
import { buildSearchEntries } from '../logic/filter.js';
import { quantitiesByPrinting } from '../logic/stats.js';
import { listSets, cardsOfSet, progressOfSet, setProgress, percent } from '../logic/sets.js';
import { make } from './cardList.js';

let entries = [];             // alle Karten (aufbereitet)
let quantities = new Map();   // printing_id → Anzahl
let cardDataDirty = true;     // Kartendaten noch nie geladen oder neu importiert
let collectionDirty = true;   // Sammlung von außen geändert
const setCardsCache = new Map();   // Set-Code → cardsOfSet(); hängt nur an den Kartendaten

let currentSetCode = null;    // null = Übersicht
let isVisible = false;
let loadToken = 0;            // verhindert, dass eine ältere, langsamere Ladung eine neuere überschreibt
let activeTab = 'binder';     // 'binder' (Ordner) oder 'list'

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
}

// ===== Start und Anzeigen =====

// Von collectionView.js aufgerufen, wenn der Reiter "Sets" sichtbar wird.
//   setCode = Set aus der Adresse oder null für die Übersicht
export function showSetProgressView(setCode) {
  isVisible = true;
  currentSetCode = setCode || null;
  el('set-overview').hidden = Boolean(currentSetCode);
  el('set-detail').hidden = !currentSetCode;
  if (currentSetCode) window.scrollTo(0, 0);
  refresh();
}

export function hideSetProgressView() {
  isVisible = false;
  el('set-overview').hidden = true;
  el('set-detail').hidden = true;
}

export function initSetProgressView() {
  for (const button of document.querySelectorAll('#set-detail .tab')) {
    button.addEventListener('click', () => showTab(button.dataset.tab));
  }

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
