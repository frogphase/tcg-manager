// deckParts.js – Darstellungs-Bausteine, die eigene Decks (deckView.js, deckEditor.js)
// und Decks von Freunden (friendDeckView.js) gemeinsam nutzen:
// - deckListItem:      eine antippbare Zeile in einer Deck-Liste
// - renderCheckResult: Ergebnis der Regelprüfung mit aufklappbaren Problemen
// - copyDeckList:      Deckliste in die Zwischenablage (für Sorcery Online)
// - renderDeckStats:   Statistik (Kostenkurve, Schwellen pro Element, Kartentypen)
// Alles kommt per textContent/createElement in die Seite, nie als HTML.

import { checkDeck, problemText, deckCountsText, problemCountText, deckListText } from '../logic/decks.js';
import { costCurve, thresholdStats, typeStats, THRESHOLD_LABELS } from '../logic/deckStats.js';
import { make } from './cardList.js';
import { showMessage } from './ui.js';

const formatNumber = (n) => n.toLocaleString('de-DE');

// Ein Deck in einer Liste: ganze Zeile antippbar, Name + Prüfergebnis, darunter die Zahlen.
//   href = Ziel beim Antippen, z. B. "#decks/<id>"
// Ohne Kartendaten (cardsById leer) kein ✓/⚠, weil Seltenheit und Typ unbekannt sind.
export function deckListItem(deck, cardsById, href) {
  const result = checkDeck(deck.cards, cardsById);

  const nameRow = make('span', 'deck-name-row');
  nameRow.append(make('span', 'deck-name', deck.name));
  if (cardsById.size > 0) {
    nameRow.append(result.valid
      ? make('span', 'deck-badge ok', '✓ spielbereit')
      : make('span', 'deck-badge problem', `⚠ ${problemCountText(result.problems.length)}`));
  }

  const link = make('a', 'deck-link');
  link.href = href;
  link.append(nameRow, make('span', 'deck-counts', deckCountsText(result.counts)));

  const item = make('li', 'deck-item');
  item.append(link);
  return item;
}

// Zeigt Zahlen und Prüfergebnis eines Decks an.
//   elements = { counts, result, problems, details } (die HTML-Elemente der jeweiligen Seite)
export function renderCheckResult(elements, cards, cardsById) {
  const result = checkDeck(cards, cardsById);
  elements.counts.textContent = deckCountsText(result.counts);

  const resultEl = elements.result;
  let problems = result.problems;
  if (cardsById.size === 0) {
    // Ohne Kartendaten nur die Zählregeln zeigen, nicht "unbekannte Karte" für jede Karte
    problems = problems.filter((p) => p.type !== 'unknown-card');
    const link = make('a', '', 'Einstellungen');
    link.href = '#einstellungen';
    resultEl.className = 'deck-check-result';
    resultEl.replaceChildren('Für die vollständige Prüfung fehlen die Kartendaten. Lade sie in den ', link, '.');
  } else if (result.valid) {
    resultEl.className = 'deck-check-result success';
    resultEl.textContent = '✓ spielbereit: Das Deck erfüllt alle Regeln.';
  } else {
    resultEl.className = 'deck-check-result problem';
    resultEl.textContent = `⚠ ${problemCountText(problems.length)}`;
  }
  elements.problems.replaceChildren(...problems.map((p) => make('li', '', problemText(p))));
  elements.details.hidden = problems.length === 0;
}

// Kopiert die Deckliste in die Zwischenablage und meldet das Ergebnis in messageEl.
// Geht das nicht, erscheint die Liste markiert in fallbackEl (Textfeld) zum Kopieren per Hand.
export async function copyDeckList(cards, cardsById, messageEl, fallbackEl) {
  fallbackEl.hidden = true;

  const result = deckListText(cards, cardsById);
  if (result.lineCount === 0) {
    showMessage(messageEl, 'Im Deck sind keine bekannten Karten, die man kopieren könnte.', 'error');
    return;
  }

  let summary = `${formatNumber(result.cardCount)} ${result.cardCount === 1 ? 'Karte' : 'Karten'} ` +
    `in ${formatNumber(result.lineCount)} ${result.lineCount === 1 ? 'Zeile' : 'Zeilen'}`;
  if (result.unknownCount > 0) {
    summary += `; ${result.unknownCount} ${result.unknownCount === 1 ? 'unbekannte Karte' : 'unbekannte Karten'} nicht kopiert`;
  }

  try {
    // Zwischenablage des Browsers; geht nur auf sicheren Seiten (https, localhost).
    // Fehlt sie, wirft schon der Zugriff einen Fehler → landet im catch.
    await navigator.clipboard.writeText(result.text);
    showMessage(messageEl,
      `Kopiert: ${summary}. Bei Sorcery Online unter „Import a deck“ einfügen.`, 'success');
  } catch (error) {
    // Notlösung: Liste anzeigen und markieren, dann per Hand kopieren
    console.warn('Kopieren in die Zwischenablage nicht möglich:', error);
    fallbackEl.value = result.text;
    fallbackEl.hidden = false;
    fallbackEl.focus();
    fallbackEl.select();
    showMessage(messageEl,
      `Automatisches Kopieren ging nicht. Die Liste (${summary}) steht unten markiert – kopiere sie per Hand.`);
  }
}

// ===== Deck-Statistik =====

const formatDecimal = (n) => n.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const formatPercent = (share) => `${Math.round(share * 100)} %`;
const cardsText = (n) => `${formatNumber(n)} ${n === 1 ? 'Karte' : 'Karten'}`;

// Kostenkurve: ein senkrechter Balken pro Kosten. Der höchste Balken ist 100 % hoch.
function renderCostCurve(curve) {
  const wrapper = make('div', 'stats-block');
  wrapper.append(make('h3', 'stats-title', 'Kostenkurve (Spellbook)'));

  if (curve.total === 0) {
    wrapper.append(make('p', 'hint', 'Noch keine Spells mit Kosten im Spellbook.'));
    return wrapper;
  }
  wrapper.append(make('p', 'stats-summary',
    `Ø ${formatDecimal(curve.average)} Kosten · ${cardsText(curve.total)}`));

  const highest = Math.max(...curve.buckets.map((b) => b.count));
  const chart = make('div', 'cost-curve');
  // Screenreader bekommen die Zahlen als Text statt der Balken
  chart.setAttribute('role', 'img');
  chart.setAttribute('aria-label', 'Karten pro Kosten: ' +
    curve.buckets.map((b) => `${b.label}: ${b.count}`).join(', '));
  for (const bucket of curve.buckets) {
    const bar = make('div', 'cost-bar');
    // Höhe in Prozent; leere Kosten bekommen keinen Balken
    bar.style.height = `${(bucket.count / highest) * 100}%`;
    const barArea = make('div', 'cost-bar-area');
    barArea.append(bar);
    const column = make('div', 'cost-column');
    column.append(
      make('span', 'cost-count', bucket.count > 0 ? String(bucket.count) : ''),
      barArea,
      make('span', 'cost-label', bucket.label));
    chart.append(column);
  }
  wrapper.append(chart);
  if (curve.noCost > 0) {
    wrapper.append(make('p', 'hint', `${cardsText(curve.noCost)} ohne Kostenangabe nicht mitgezählt.`));
  }
  return wrapper;
}

// Pro Element: Was brauchen die Spells, was liefern die Sites? Warnung, wenn keine Site liefert.
function renderThresholds(stats) {
  const wrapper = make('div', 'stats-block');
  wrapper.append(make('h3', 'stats-title', 'Elemente und Schwellen'));

  if (stats.length === 0) {
    wrapper.append(make('p', 'hint', 'Keine Karte im Deck braucht oder liefert ein Element.'));
    return wrapper;
  }

  const list = make('ul', 'threshold-list');
  for (const s of stats) {
    const name = make('span', `threshold-name element-${s.element}`, THRESHOLD_LABELS[s.element]);

    const need = s.spells > 0
      ? `${s.spells} ${s.spells === 1 ? 'Spell braucht' : 'Spells brauchen'} es · höchste Schwelle ${s.maxNeed}`
      : 'Kein Spell braucht es';
    const give = s.sites > 0
      ? `${s.sites} ${s.sites === 1 ? 'Site liefert' : 'Sites liefern'} es (${s.symbols} ${s.symbols === 1 ? 'Symbol' : 'Symbole'})`
      : 'Keine Site liefert es';

    const item = make('li', 'threshold-row');
    item.append(name, make('span', 'threshold-detail', need), make('span', 'threshold-detail', give));
    if (s.missing) {
      item.classList.add('problem');
      item.append(make('span', 'threshold-warning',
        `⚠ Keine Site im Atlas liefert ${THRESHOLD_LABELS[s.element]}.`));
    }
    list.append(item);
  }
  wrapper.append(list);
  return wrapper;
}

// Kartentypen als waagerechte Balken mit Anzahl und Anteil
function renderTypes(stats) {
  const wrapper = make('div', 'stats-block');
  wrapper.append(make('h3', 'stats-title', 'Kartentypen (Spellbook)'));

  if (stats.total === 0) {
    wrapper.append(make('p', 'hint', 'Noch keine Karten im Spellbook.'));
    return wrapper;
  }
  const list = make('ul', 'type-bars');
  for (const t of stats.types) {
    const bar = make('div', 'type-bar');
    bar.style.width = `${t.share * 100}%`;
    const track = make('div', 'type-bar-track');
    track.append(bar);
    const item = make('li', 'type-row');
    item.append(
      make('span', 'type-name', t.type),
      track,
      make('span', 'type-count', `${t.count} · ${formatPercent(t.share)}`));
    list.append(item);
  }
  wrapper.append(list);
  return wrapper;
}

// Baut die ganze Statistik in container. Avatar und Collection zählen nicht mit.
export function renderDeckStats(container, cards, cardsById) {
  if (cardsById.size === 0) {
    const link = make('a', '', 'Einstellungen');
    link.href = '#einstellungen';
    const hint = make('p', 'list-status');
    hint.append('Für die Statistik fehlen die Kartendaten. Lade sie in den ', link, '.');
    container.replaceChildren(hint);
    return;
  }
  if (!cards.some((c) => c.section === 'spellbook' || c.section === 'atlas')) {
    container.replaceChildren(make('p', 'list-status', 'Im Spellbook und Atlas sind noch keine Karten.'));
    return;
  }

  const curve = costCurve(cards, cardsById);
  const parts = [
    make('p', 'hint', 'Gezählt werden Spellbook und Atlas, ohne Avatar und Collection.'),
    renderCostCurve(curve),
    renderThresholds(thresholdStats(cards, cardsById)),
    renderTypes(typeStats(cards, cardsById)),
  ];
  if (curve.unknown > 0) {
    parts.push(make('p', 'hint',
      `${cardsText(curve.unknown)} im Spellbook fehlen in den Kartendaten und sind nicht mitgezählt.`));
  }
  container.replaceChildren(...parts);
}
