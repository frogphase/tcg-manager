// diaryParts.js – Darstellungs-Bausteine für das Tagebuch, gemeinsam genutzt vom eigenen
// Tagebuch (diaryView.js) und vom Tagebuch eines Freundes (friendsView.js):
// - renderDiaryMonths:   Einträge nach Monaten gruppiert ("Dezember 2026")
// - diaryItemHead:       Kopf eines Eintrags: links groß der Tag, rechts Titel und Zusatzinfos
// - renderSnapshotCards: Kartenliste eines eingefrorenen Deck-Stands, nach Bereichen
// - kindTag:             farbiges Etikett für den Typ (Kauf, Event …)
// - renderEntrySections: Leseansicht eines Eintrags (nur ausgefüllte Bausteine)
// - snapshotInfoText:    "Stand vom 13.12.2026, 20:15 · Avatar 1/1 · Spellbook 60/60 …"
// Alles kommt per textContent/createElement in die Seite, nie als HTML.

import {
  groupByMonth, dateParts, entryMetaParts, matchRecord, recordText, MATCH_RESULT_LABELS, MATCH_RESULT_SHORT,
  DIARY_KIND_LABELS, formatPrice,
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
  const titleRow = make('span', 'diary-item-title-row');
  const tag = kindTag(entry.kind);
  if (tag) titleRow.append(tag);
  titleRow.append(make('span', 'diary-item-title', entry.title));
  text.append(titleRow);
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

// Farbiges Etikett für den Typ eines Eintrags, z. B. "Kauf". null = kein Typ → null.
export function kindTag(kind) {
  if (!kind) return null;
  return make('span', `diary-kind diary-kind-${kind}`, DIARY_KIND_LABELS[kind] ?? kind);
}

// Ein Abschnitt der Leseansicht: Überschrift und Inhalt in einem Kasten
function readSection(title, ...content) {
  const section = make('section', 'diary-read-section');
  section.append(make('h3', 'diary-read-title', title), ...content.filter(Boolean));
  return section;
}

// Liste der Matches: farbiges S/N/U, dahinter "gegen Gegner"
function renderMatchList(matches) {
  const list = make('ol', 'diary-match-readonly');
  list.append(...matches.map((m) => {
    const item = make('li', 'diary-match-read');
    const badge = make('span', `diary-result-badge diary-result-${m.result}`, MATCH_RESULT_SHORT[m.result]);
    badge.setAttribute('aria-hidden', 'true');
    item.append(badge, make('span', '', m.opponent
      ? `${MATCH_RESULT_LABELS[m.result]} gegen ${m.opponent}`
      : MATCH_RESULT_LABELS[m.result]));
    return item;
  }));
  return list;
}

// Inhalt eines Eintrags zum Lesen: nur die ausgefüllten Bausteine, jeder in einem Kasten.
//   context.cardsById  Karten (für die Liste des Deck-Stands)
//   context.deckExtra  zusätzliche Elemente im Deck-Kasten (eigenes Tagebuch: Vergleich, Knöpfe)
//   context.source     Elemente für den Kasten "Karten aus diesem Eintrag" (null = nicht anzeigen)
//   context.sourceTitle Überschrift dieses Kastens
//   context.emptyText  Text, wenn nichts ausgefüllt ist
// Liefert eine Liste von Elementen.
export function renderEntrySections(entry, context) {
  const sections = [];

  // Kurze Fakten: Ort, Platzierung, Bilanz
  const facts = [];
  const fact = (label, value) => {
    const row = make('div', 'diary-fact');
    row.append(make('span', 'diary-fact-label', label), make('span', 'diary-fact-value', value));
    return row;
  };
  if (entry.price !== null && entry.price !== undefined) facts.push(fact('Preis', formatPrice(entry.price)));
  if (entry.place) facts.push(fact('Ort / Event', entry.place));
  if (entry.placement) facts.push(fact('Platzierung', entry.placement));
  if (entry.matches.length > 0) {
    const r = matchRecord(entry.matches);
    const parts = [`${r.win} ${r.win === 1 ? 'Sieg' : 'Siege'}`, `${r.loss} ${r.loss === 1 ? 'Niederlage' : 'Niederlagen'}`];
    if (r.draw > 0) parts.push(`${r.draw} Unentschieden`);
    facts.push(fact('Bilanz', parts.join(' · ')));
  }
  if (facts.length > 0) {
    const box = make('div', 'diary-facts');
    box.append(...facts);
    sections.push(box);
  }

  if (entry.matches.length > 0) sections.push(readSection('Matches', renderMatchList(entry.matches)));

  if (entry.deck_snapshot) {
    const snapshot = entry.deck_snapshot;
    const details = make('details', 'diary-snapshot-details');
    details.append(make('summary', '', 'Liste von damals ansehen'), renderSnapshotCards(snapshot, context.cardsById));
    sections.push(readSection('Deck',
      make('p', 'diary-read-deck-name', snapshot.name),
      make('p', 'hint', snapshotInfoText(snapshot)),
      ...(context.deckExtra ?? []),
      details));
  }

  if (context.source) sections.push(readSection(context.sourceTitle ?? 'Herkunft', ...context.source));

  if (entry.note) sections.push(readSection('Notiz', make('p', 'diary-read-note', entry.note)));

  if (sections.length === 0) sections.push(make('p', 'hint diary-read-empty', context.emptyText ?? 'Keine weiteren Angaben.'));
  return sections;
}

// Inhalt eines Eintrags zum Lesen (Tagebuch eines Freundes, aufgeklappt unter der Zeile)
export function renderEntryBody(entry, cardsById) {
  const body = make('div', 'diary-entry-body');
  body.append(...renderEntrySections(entry, { cardsById }));
  return body;
}
