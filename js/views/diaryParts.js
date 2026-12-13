// diaryParts.js – Darstellungs-Bausteine für das Tagebuch, gemeinsam genutzt vom eigenen
// Tagebuch (diaryView.js) und vom Tagebuch eines Freundes (friendsView.js):
// - renderDiaryMonths:   Einträge nach Monaten gruppiert ("Dezember 2026")
// - diaryItemHead:       Kopf eines Eintrags: links groß der Tag, rechts Titel und Zusatzinfos
// - renderSnapshotCards: Kartenliste eines eingefrorenen Deck-Stands, nach Bereichen
// - snapshotInfoText:    "Stand vom 13.12.2026, 20:15 · Avatar 1/1 · Spellbook 60/60 …"
// Alles kommt per textContent/createElement in die Seite, nie als HTML.

import {
  groupByMonth, dateParts, entryMetaParts, matchRecord, recordText, MATCH_RESULT_LABELS,
} from '../logic/diary.js';
import { groupDeckCards, countSections, deckCountsText, SECTION_LABELS } from '../logic/decks.js';
import { make } from './cardList.js';

const formatNumber = (n) => n.toLocaleString('de-DE');

// Kopf eines Eintrags (für Link oder aufklappbare Zeile)
export function diaryItemHead(entry) {
  const parts = dateParts(entry.entry_date);
  const day = make('span', 'diary-day');
  day.append(make('span', 'diary-day-number', String(parts.day)), make('span', 'diary-weekday', parts.weekday));

  const text = make('span', 'diary-item-text');
  text.append(make('span', 'diary-item-title', entry.title));
  const meta = entryMetaParts(entry);
  if (meta.length > 0) text.append(make('span', 'diary-item-meta', meta.join(' · ')));

  // Kleine Bilanz rechts, z. B. "2–1" grün/rot gefärbt je nach Ergebnis
  const head = make('span', 'diary-item-head');
  head.append(day, text);
  const record = matchRecord(entry.matches);
  if (record.total > 0) {
    const mood = record.win > record.loss ? 'ok' : record.win < record.loss ? 'problem' : '';
    head.append(make('span', `diary-record ${mood}`.trim(), recordText(entry.matches)));
  }
  return head;
}

// Baut die Monatsgruppen. renderItem(entry) liefert das <li> für einen Eintrag.
export function renderDiaryMonths(entries, renderItem) {
  return groupByMonth(entries).map((group) => {
    const wrapper = make('section', 'diary-month');
    const list = make('ul', 'diary-list');
    list.append(...group.entries.map(renderItem));
    wrapper.append(make('h2', 'diary-month-title', group.label), list);
    return wrapper;
  });
}

// "Stand vom 13.12.2026, 20:15 · Avatar 1/1 · Spellbook 60/60 · Atlas 30/30"
export function snapshotInfoText(snapshot) {
  const counts = deckCountsText(countSections(snapshot.cards));
  if (!snapshot.taken_at) return counts;
  const taken = new Date(snapshot.taken_at).toLocaleString('de-DE', {
    day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  return `Stand vom ${taken} · ${counts}`;
}

// Kartenliste eines Deck-Stands, nach Bereichen: "2× Kartenname"
export function renderSnapshotCards(snapshot, cardsById) {
  const wrapper = make('div', 'diary-snapshot-cards');
  if (snapshot.cards.length === 0) {
    wrapper.append(make('p', 'hint', 'Das Deck war damals leer.'));
    return wrapper;
  }
  for (const group of groupDeckCards(snapshot.cards, cardsById)) {
    const list = make('ul', 'diary-snapshot-list');
    list.append(...group.rows.map((row) =>
      make('li', '', `${row.quantity}× ${row.card?.name ?? `Unbekannte Karte (${row.card_id})`}`)));
    wrapper.append(
      make('h3', 'deck-section-title', `${SECTION_LABELS[group.section]} (${formatNumber(group.count)})`),
      list);
  }
  return wrapper;
}

// Inhalt eines Eintrags zum Lesen (Tagebuch eines Freundes): alle ausgefüllten Bausteine.
export function renderEntryBody(entry, cardsById) {
  const body = make('div', 'diary-entry-body');
  const line = (label, value) => {
    const p = make('p', 'diary-entry-line');
    p.append(make('span', 'diary-entry-label', `${label}: `), value);
    return p;
  };
  if (entry.place) body.append(line('Ort / Event', entry.place));
  if (entry.placement) body.append(line('Platzierung', entry.placement));
  if (entry.matches.length > 0) {
    const list = make('ol', 'diary-match-readonly');
    list.append(...entry.matches.map((m) => make('li', `diary-result-${m.result}`,
      m.opponent ? `${MATCH_RESULT_LABELS[m.result]} gegen ${m.opponent}` : MATCH_RESULT_LABELS[m.result])));
    body.append(make('p', 'diary-entry-label', 'Matches:'), list);
  }
  if (entry.note) body.append(make('p', 'deck-note', entry.note));
  if (entry.deck_snapshot) {
    const details = make('details', 'diary-snapshot-details');
    details.append(make('summary', '', `Deck: ${entry.deck_snapshot.name}`),
      make('p', 'hint', snapshotInfoText(entry.deck_snapshot)),
      renderSnapshotCards(entry.deck_snapshot, cardsById));
    body.append(details);
  }
  if (body.childElementCount === 0) body.append(make('p', 'hint', 'Keine weiteren Angaben.'));
  return body;
}
