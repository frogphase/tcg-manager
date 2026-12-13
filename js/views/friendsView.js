// friendsView.js – Ansicht "Freunde":
// - #freunde        Liste der Freunde mit Größe ihrer Sammlung
// - #freunde/<id>   Decks eines Freundes (Liste), sein Tagebuch und seine Sammlung, verglichen mit meiner
// - #freunde/<id>/<deck>  ein Deck des Freundes (zeigt friendDeckView.js)
// Braucht Anmeldung und Internet: Die Sammlungen der Freunde liegen nur auf dem Server.
// Daten kommen nur über storage.js, Filtern/Vergleichen nur über logic/.

import {
  getAllCards, getAllPrintings, getCollection, getFriendsOverview, getFriendCollection, getFriendDecks,
  getFriendDiary,
} from '../storage.js';
import { getActiveUser } from '../auth.js';
import { buildSearchEntries, filterEntries } from '../logic/filter.js';
import { quantitiesByPrinting, countOwned, totalCopies } from '../logic/stats.js';
import { compareEntries } from '../logic/compare.js';
import { sortDecks } from '../logic/decks.js';
import { make, cardDetailsText, printingLabel, printingSubText } from './cardList.js';
import { deckListItem } from './deckParts.js';
import { diaryItemHead, renderDiaryMonths, renderEntryBody } from './diaryParts.js';
import { initFriendDeckView, showFriendDeck, leaveFriendDeck } from './friendDeckView.js';

const PAGE_SIZE = 100;

let entries = null;            // alle Karten (aufbereitet), einmal geladen
let cardsById = new Map();     // card_id → Karte (für die Regelprüfung der Decks), mit entries geladen
let friend = null;             // { id, displayName, quantities }
let myQuantities = new Map();  // printing_id → Anzahl (meine Sammlung)
let expandedCardId = null;
let visibleLimit = PAGE_SIZE;
let currentParam = null;       // zuletzt angezeigte Freundes-ID (oder null = Liste)
let currentSub = null;         // zuletzt angezeigte Deck-ID des Freundes (oder null)
// Zähler gegen veraltete Antworten: Wechselt man schnell zwischen Freunden, darf eine
// langsame alte Antwort die neue Anzeige nicht überschreiben.
let loadToken = 0;

const el = (id) => document.getElementById(id);
const formatNumber = (n) => n.toLocaleString('de-DE');
const copiesText = (n) => `${formatNumber(n)} ${n === 1 ? 'Exemplar' : 'Exemplare'}`;

// Statuszeile: in der Detailansicht unter Suche und Filter, sonst oben.
// Die jeweils andere wird geleert.
function activeStatusElement() {
  const detailVisible = !el('friend-detail').hidden;
  el(detailVisible ? 'friends-status' : 'friend-status').textContent = '';
  return el(detailVisible ? 'friend-status' : 'friends-status');
}

function showStatus(text, type = '') {
  const status = activeStatusElement();
  status.className = `list-status ${type}`.trim();
  status.textContent = text;
}

// Status mit Link, z. B. "… in den Einstellungen …"
function showStatusWithLink(before, linkText, href, after) {
  const link = make('a', '', linkText);
  link.href = href;
  const status = activeStatusElement();
  status.className = 'list-status';
  status.replaceChildren(before, link, after);
}

// ===== Liste der Freunde =====

// Kartendaten einmal laden (bis neue importiert werden)
async function loadCardData() {
  if (!entries) {
    const [cards, printings] = await Promise.all([getAllCards(), getAllPrintings()]);
    cardsById = new Map(cards.map((card) => [card.id, card]));
    entries = buildSearchEntries(cards, printings);
  }
}

async function showFriendList() {
  const token = ++loadToken;
  el('friend-detail').hidden = true;
  el('friends-list').hidden = false;
  el('friends-list').replaceChildren();
  showStatus('Freunde werden geladen …');

  try {
    const friends = await getFriendsOverview();
    if (token !== loadToken) return;

    if (friends.length === 0) {
      showStatus('Noch keine Freunde da. Konten legt der Admin im Supabase-Dashboard an.');
      return;
    }
    showStatus('');
    el('friends-list').replaceChildren(...friends.map((f) => {
      const link = make('a', 'friend-link');
      link.href = `#freunde/${encodeURIComponent(f.id)}`;
      link.append(make('span', 'friend-name', f.displayName), make('span', 'friend-count', copiesText(f.copies)));
      const item = make('li', 'friend-item');
      item.append(link);
      return item;
    }));
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Freunde konnten nicht geladen werden:', error);
    showStatus(`Freunde konnten nicht geladen werden: ${error.message}`, 'error');
  }
}

// ===== Sammlung eines Freundes =====

// Beschriftet die Auswahlliste mit dem Namen des Freundes.
function updateFilterLabels(name) {
  const labels = {
    all: `Alle Karten von ${name}`,
    missing: `Hat ${name}, fehlt mir`,
    both: 'Haben wir beide',
    'mine-only': `Habe nur ich, ${name} nicht`,
  };
  for (const option of el('friend-filter').options) {
    option.textContent = labels[option.value];
  }
}

async function showFriendDetail(friendId) {
  const token = ++loadToken;
  el('friends-list').hidden = true;
  el('friend-detail').hidden = false;

  // Anderer Freund als vorher: Suche und Filter zurücksetzen
  if (friend?.id !== friendId) {
    friend = null;
    expandedCardId = null;
    visibleLimit = PAGE_SIZE;
    el('friend-query').value = '';
    el('friend-filter').value = 'all';
    el('friend-summary').textContent = '';
    el('friend-results').replaceChildren();
    el('friend-more').hidden = true;
    el('friend-decks-title').textContent = 'Decks';
    el('friend-deck-list').replaceChildren();
    el('friend-diary-title').textContent = 'Tagebuch';
    el('friend-diary-list').replaceChildren();
  }
  showStatus('Sammlung wird geladen …');
  // Decks unabhängig von der Sammlung laden: Ein Fehler beim einen stört das andere nicht
  showFriendDecks(friendId, token);
  showFriendDiary(friendId, token);

  try {
    await loadCardData();
    const [mine, theirs] = await Promise.all([getCollection(), getFriendCollection(friendId)]);
    if (token !== loadToken) return;

    myQuantities = quantitiesByPrinting(mine);
    friend = { id: friendId, displayName: theirs.displayName, quantities: quantitiesByPrinting(theirs.entries) };
    updateFilterLabels(friend.displayName);

    if (entries.length === 0) {
      el('friend-results').replaceChildren();
      showStatusWithLink('Keine Kartendaten vorhanden. Lade sie in den ', 'Einstellungen', '#einstellungen', '.');
      return;
    }
    renderDetail();
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Sammlung des Freundes konnte nicht geladen werden:', error);
    showStatus(`Sammlung konnte nicht geladen werden: ${error.message}`, 'error');
  }
}

// Liste der Decks des Freundes. token: wie in showFriendDetail (gegen veraltete Antworten).
async function showFriendDecks(friendId, token) {
  const status = el('friend-decks-status');
  status.className = 'list-status';
  status.textContent = 'Decks werden geladen …';

  try {
    const [{ displayName, decks }] = await Promise.all([getFriendDecks(friendId), loadCardData()]);
    if (token !== loadToken) return;

    el('friend-decks-title').textContent = `Decks von ${displayName}`;
    status.textContent = decks.length === 0 ? `${displayName} hat noch keine Decks.` : '';
    el('friend-deck-list').replaceChildren(...sortDecks(decks).map((deck) => deckListItem(deck, cardsById,
      `#freunde/${encodeURIComponent(friendId)}/${encodeURIComponent(deck.id)}`)));
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Decks des Freundes konnten nicht geladen werden:', error);
    el('friend-deck-list').replaceChildren();
    status.className = 'list-status error';
    status.textContent = `Decks konnten nicht geladen werden: ${error.message}`;
  }
}

// Tagebuch des Freundes: nur lesen, jeder Eintrag lässt sich aufklappen.
async function showFriendDiary(friendId, token) {
  const status = el('friend-diary-status');
  status.className = 'list-status';
  status.textContent = 'Tagebuch wird geladen …';

  try {
    const [{ displayName, entries: diary }] = await Promise.all([getFriendDiary(friendId), loadCardData()]);
    if (token !== loadToken) return;

    el('friend-diary-title').textContent = `Tagebuch von ${displayName}`;
    status.textContent = diary.length === 0 ? `${displayName} hat noch keine Tagebuch-Einträge.` : '';
    el('friend-diary-list').replaceChildren(...renderDiaryMonths(diary, (entry) => {
      const details = make('details', 'diary-item-details');
      const summary = make('summary', 'diary-link');
      summary.append(diaryItemHead(entry));
      details.append(summary, renderEntryBody(entry, cardsById));
      const item = make('li', 'diary-item');
      item.append(details);
      return item;
    }));
  } catch (error) {
    if (token !== loadToken) return;
    console.error('Tagebuch des Freundes konnte nicht geladen werden:', error);
    el('friend-diary-list').replaceChildren();
    status.className = 'list-status error';
    status.textContent = `Tagebuch konnte nicht geladen werden: ${error.message}`;
  }
}

function renderDetail() {
  const name = friend.displayName;
  el('friend-summary').textContent = `${name}: ${copiesText(totalCopies(friend.quantities))}`;

  const mode = el('friend-filter').value;
  const compared = compareEntries(entries, myQuantities, friend.quantities, mode);
  const results = filterEntries(compared, { query: el('friend-query').value });
  const shown = results.slice(0, visibleLimit);

  el('friend-results').replaceChildren(...shown.map(renderFriendCard));

  if (results.length > 0) {
    showStatus(results.length === 1 ? '1 Karte' : `${formatNumber(results.length)} Karten`);
  } else if (el('friend-query').value.trim()) {
    showStatus('Keine Karte passt zum Suchbegriff.');
  } else {
    const empty = {
      all: `${name} hat noch keine Karten eingetragen.`,
      missing: `${name} hat keine Karte, die dir fehlt.`,
      both: 'Ihr habt keine Karte gemeinsam.',
      'mine-only': `Du hast keine Karte, die ${name} fehlt.`,
    };
    showStatus(empty[mode] ?? '');
  }

  const remaining = results.length - shown.length;
  el('friend-more').hidden = remaining <= 0;
  el('friend-more').textContent = `Weitere anzeigen (${formatNumber(remaining)} übrig)`;
}

// Kleines Abzeichen mit Anzahl, z. B. "Tobi 2". Bei 0 abgeschwächt.
function countBadge(label, count, className) {
  const badge = make('span', `compare-badge ${className}${count === 0 ? ' zero' : ''}`);
  badge.append(make('span', 'compare-label', label), ` ${count}`);
  return badge;
}

// Eine Karte in der Vergleichsliste (nur ansehen, kein −/+).
function renderFriendCard(entry) {
  const { card, sets, printings } = entry;
  const theirs = countOwned(printings, friend.quantities);
  const mine = countOwned(printings, myQuantities);
  const isExpanded = card.id === expandedCardId;

  const item = make('li', 'card-item');
  const header = make('button', 'card-header');
  header.type = 'button';
  header.setAttribute('aria-expanded', String(isExpanded));

  const counts = make('span', 'compare-counts');
  counts.append(countBadge(friend.displayName, theirs, 'friend'), countBadge('Ich', mine, 'me'));
  const nameRow = make('div', 'card-name-row');
  nameRow.append(make('span', 'card-name', card.name), counts);

  header.append(
    nameRow,
    make('div', 'card-details', cardDetailsText(card)),
    make('div', 'card-sets', sets.map((set) => set.name).join(', '))
  );
  header.addEventListener('click', () => {
    expandedCardId = isExpanded ? null : card.id;
    renderDetail();
  });
  item.append(header);

  if (isExpanded) {
    // Nur Drucke zeigen, die einer von beiden besitzt
    const list = make('ul', 'printing-list');
    for (const printing of printings) {
      const t = friend.quantities.get(printing.id) ?? 0;
      const m = myQuantities.get(printing.id) ?? 0;
      if (t === 0 && m === 0) continue;
      const info = make('div', 'printing-info');
      info.append(make('div', 'printing-title', printingLabel(printing)),
        make('div', 'printing-sub', printingSubText(printing)));
      const rowCounts = make('span', 'compare-counts');
      rowCounts.append(countBadge(friend.displayName, t, 'friend'), countBadge('Ich', m, 'me'));
      const row = make('li', 'printing-row');
      row.append(info, rowCounts);
      list.append(row);
    }
    const panel = make('div', 'printing-panel');
    panel.append(list);
    item.append(panel);
  }
  return item;
}

// ===== Start und Anzeigen =====

// Wird von app.js aufgerufen, wenn die Ansicht sichtbar wird.
// param = Freundes-ID aus der Adresse (#freunde/<id>) oder null für die Liste,
// sub   = Deck-ID (#freunde/<id>/<deck>) oder null.
export function showFriendsView(param, sub = null) {
  currentParam = param;
  currentSub = sub;
  if (!getActiveUser()) {
    loadToken++;
    leaveFriendDeck();
    el('friends-list').hidden = true;
    el('friend-detail').hidden = true;
    showStatusWithLink('Melde dich in den ', 'Einstellungen', '#einstellungen',
      ' an, um die Sammlungen deiner Freunde zu sehen.');
    return;
  }
  if (param && sub) {
    // Deckseite: Liste und Sammlung ausblenden, laufendes Laden dort verwerfen
    loadToken++;
    el('friends-list').hidden = true;
    el('friend-detail').hidden = true;
    el('friends-status').textContent = '';
    showFriendDeck(param, sub);
    return;
  }
  leaveFriendDeck();
  if (param) {
    showFriendDetail(param);
  } else {
    showFriendList();
  }
}

export function initFriendsView() {
  el('friend-query').addEventListener('input', () => {
    visibleLimit = PAGE_SIZE;
    if (friend) renderDetail();
  });
  el('friend-filter').addEventListener('change', () => {
    visibleLimit = PAGE_SIZE;
    if (friend) renderDetail();
  });
  el('friend-more').addEventListener('click', () => {
    visibleLimit += PAGE_SIZE;
    renderDetail();
  });

  window.addEventListener('carddata-changed', () => {
    entries = null;
    cardsById = new Map();
  });

  // An- oder Abmeldung: Ansicht neu aufbauen, falls sie gerade sichtbar ist
  window.addEventListener('collection-changed', (event) => {
    if (event.detail?.source === 'auth' && !el('view-freunde').hidden) {
      showFriendsView(currentParam, currentSub);
    }
  });

  initFriendDeckView();
}
