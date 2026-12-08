// deckParts.js – Darstellungs-Bausteine, die eigene Decks (deckView.js, deckEditor.js)
// und Decks von Freunden (friendDeckView.js) gemeinsam nutzen:
// - deckListItem:      eine antippbare Zeile in einer Deck-Liste
// - renderCheckResult: Ergebnis der Regelprüfung mit aufklappbaren Problemen
// - copyDeckList:      Deckliste in die Zwischenablage (für Sorcery Online)
// Alles kommt per textContent/createElement in die Seite, nie als HTML.

import { checkDeck, problemText, deckCountsText, problemCountText, deckListText } from '../logic/decks.js';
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
