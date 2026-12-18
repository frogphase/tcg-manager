// cardList.js – gemeinsamer Baustein für Suche und "Meine Sammlung":
// eine Kartenzeile, die sich antippen lässt und dann ihre Schlagworte und Drucke mit −/+ zeigt.

import { changeQuantityWithUndo, undoQuantityChange } from '../storage.js';
import { countOwned } from '../logic/stats.js';
import { imageUrl } from '../cardImages.js';
import { officialCardUrl } from '../cardLinks.js';
import { openImageViewer } from './imageViewer.js';
import { getTagsOf, tagLineText, renderTagEditor } from './cardTags.js';
import { isFavorite } from '../logic/tags.js';
import { getPriceOf, priceDateText } from './cardPrices.js';
import { formatEuro, cheapestCardPrices } from '../logic/prices.js';

// Schutz vor versehentlichem Tippen: −/+ sind gesperrt, bis man bei einer Karte
// „Anzahl ändern“ antippt. Entsperrt bleibt nur diese eine Karte, bis sie zugeklappt wird.
// (Modulweit gemerkt, weil die Listen nach jeder Änderung neu aufgebaut werden.)
let unlockedCardId = null;

// Element mit Klasse und Text erzeugen (Text per textContent → Schutz vor XSS)
export function make(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

// Anzeige-Texte für Werte aus den Daten, die nicht selbsterklärend sind
const ELEMENT_LABELS = { None: 'Ohne Element' };
export const elementLabel = (element) => ELEMENT_LABELS[element] ?? element;

// "PreconstructedDeck" → "Preconstructed Deck"
export const productLabel = (product) => product?.replace(/([a-z])([A-Z])/g, '$1 $2');

// Zweite Zeile einer Karte: Typ · Seltenheit · Element(e) · Kosten (nur was vorhanden ist)
// Trennzeile in einer Trefferliste: Ab hier wurde die Karte nicht über den Namen gefunden,
// sondern über Kartentext oder Schlagworte (siehe searchEntries in logic/filter.js)
export function renderTextMatchDivider(count) {
  const item = make('li', 'list-divider',
    `Im Kartentext oder Schlagwort gefunden (${count.toLocaleString('de-DE')})`);
  item.setAttribute('role', 'separator');
  return item;
}

// Baut die Listeneinträge für die sichtbaren Treffer und setzt die Trennzeile an die
// richtige Stelle. shown = sichtbare Treffer, nameCount/total aus searchEntries.
export function withTextMatchDivider(items, nameCount, total) {
  if (nameCount >= total || nameCount >= items.length) return items;
  return [...items.slice(0, nameCount), renderTextMatchDivider(total - nameCount), ...items.slice(nameCount)];
}

export function cardDetailsText(card) {
  return [
    card.type,
    card.rarity,
    card.elements.map(elementLabel).join(', '),
    card.cost !== null ? `Kosten ${card.cost}` : null,
  ].filter(Boolean).join(' · ');
}

// Beschriftung eines Drucks: Set · Finish · Variante (Variante z. B. "blue" bei der Spielmarke Frog)
export function printingLabel(printing) {
  return [printing.set_name, printing.finish, printing.variant].filter(Boolean).join(' · ');
}

// Zusatzzeile eines Drucks: Produkt · Künstler
export function printingSubText(printing) {
  return [productLabel(printing.product), printing.artist].filter(Boolean).join(' · ');
}

// Kleines Kartenbild eines Drucks. Antippen öffnet die Großansicht.
// Ohne Bild (oder wenn es nicht lädt) bleibt eine neutrale Fläche stehen,
// damit die Zeilen gleich ausgerichtet sind.
//   label    = Beschriftung des Drucks, z. B. "Alpha · Foil"
//   cardName = Kartenname für die Beschriftung der Großansicht
export function renderPrintingThumb(printing, label, cardName) {
  const button = make('button', 'printing-thumb');
  button.type = 'button';
  const url = imageUrl(printing, 'small');
  if (!url) {
    button.disabled = true;
    button.setAttribute('aria-label', `Kein Bild: ${label}`);
    return button;
  }

  const img = document.createElement('img');
  // crossOrigin: Bild per CORS laden. Sonst bekommt der Service Worker nur eine "undurchsichtige"
  // Antwort, die Chrome beim Speicherplatz mit mehreren MB statt ca. 10 KB anrechnet.
  img.crossOrigin = 'anonymous';
  img.loading = 'lazy';      // erst laden, wenn das Bild in die Nähe des Bildschirms kommt
  img.decoding = 'async';
  img.width = 146;           // Originalgröße "small": reserviert vorab den Platz (kein Springen)
  img.height = 204;
  img.alt = '';              // Beschriftung steht am Button, nicht doppelt vorlesen
  img.addEventListener('error', () => {
    img.remove();
    button.disabled = true;
    button.setAttribute('aria-label', `Bild nicht verfügbar: ${label}`);
  });
  img.src = url;

  button.setAttribute('aria-label', `Bild ansehen: ${label}`);
  button.addEventListener('click', () => openImageViewer({
    smallUrl: url,
    largeUrl: imageUrl(printing, 'large'),
    caption: `${cardName} – ${label}`,
  }));
  button.append(img);
  return button;
}

// Zeigt die Besitz-Anzahl neben dem Kartennamen (ausgeblendet bei 0).
function updateOwnedBadge(badge, count) {
  badge.textContent = count;
  badge.hidden = count === 0;
  badge.setAttribute('aria-label', `${count} in meiner Sammlung`);
}

// Baut einen Listeneintrag für eine Karte.
//   entry      = Eintrag aus buildSearchEntries()
//   options    = {
//     quantities: Map printing_id → Anzahl (wird bei −/+ direkt mitgeändert),
//     isExpanded: ob die Drucke gezeigt werden,
//     onToggle:   wird beim Antippen des Kopfes aufgerufen,
//     source:     Name der Ansicht ('search', 'collection'), wird im Signal mitgeschickt,
//     onChange:   optional, wird nach jeder erfolgreichen Änderung aufgerufen,
//     changeFn:   optional, ersetzt das Speichern bei −/+: async (printing, delta) →
//                 { quantity: neue Anzahl, undo: async () → Anzahl nach dem Rückgängigmachen }
//                 für diese Zeile (z. B. Sammlung mit Herkunft-Filter),
//     editable:   false = keine −/+ Buttons, nur die Anzahl (Standard true),
//     renderExtra: optional, (printing) → Element unter der Zeile eines Drucks oder null
//   }
export function renderCardItem(entry, options) {
  const { card, sets, printings } = entry;
  // Zugeklappt → beim nächsten Aufklappen wieder gesperrt
  if (!options.isExpanded && unlockedCardId === card.id) unlockedCardId = null;
  const item = make('li', 'card-item');

  // Der ganze Kopf ist ein Button: große Touch-Fläche zum Auf-/Zuklappen.
  // aria-expanded sagt Screenreadern, ob die Karte aufgeklappt ist.
  const header = make('button', 'card-header');
  header.type = 'button';
  header.setAttribute('aria-expanded', String(options.isExpanded));

  const nameRow = make('div', 'card-name-row');
  const badge = make('span', 'owned-badge');
  updateOwnedBadge(badge, countOwned(printings, options.quantities));
  // Name mit Stern davor, wenn die Karte ein Favorit ist
  const nameEl = make('span', 'card-name');
  const star = make('span', 'favorite-mark', '★ ');
  star.setAttribute('aria-label', 'Favorit');
  nameEl.append(star, card.name);
  nameRow.append(nameEl, badge);

  const details = make('div', 'card-details', cardDetailsText(card));

  const setLine = make('div', 'card-sets', sets.map((set) => set.name).join(', '));
  // Preis der Karte (günstigster Standard-Druck), wenn Preise geladen sind: "ab 0,25 €"
  const cardPrice = cheapestCardPrices(printings, getPriceOf).get(card.id);
  if (cardPrice !== undefined) setLine.append(make('span', 'card-price', ` · ab ${formatEuro(cardPrice)}`));

  // Eigene Schlagworte, z. B. "#removal #early" (unsichtbar, wenn keine), und der Stern
  const tagLine = make('div', 'card-tags');
  const showTagLine = (tags) => {
    tagLine.textContent = tagLineText(tags);
    tagLine.hidden = tagLine.textContent === '';
    star.hidden = !isFavorite(tags);
  };
  showTagLine(getTagsOf(card.id));

  header.append(nameRow, details, setLine, tagLine);
  header.addEventListener('click', options.onToggle);

  // Zeile: Vorschaubild links (eigener Button → Großansicht), daneben der Kartenkopf.
  // Das Bild ist ein eigener Button, weil Buttons nicht ineinander stecken dürfen.
  // Ist "Vorschaubilder in Listen" in den Optionen aus, blendet CSS es aus; mit
  // loading="lazy" lädt der Browser ausgeblendete Bilder dann gar nicht erst.
  const preview = listPreviewPrinting(printings, options.quantities);
  const row = make('div', 'card-row');
  if (preview) {
    const thumb = renderPrintingThumb(preview, printingLabel(preview), card.name);
    thumb.classList.add('list-thumb');
    row.append(thumb);
  }
  row.append(header);

  item.append(row);
  if (options.isExpanded) {
    item.append(renderTagEditor(card.id, showTagLine));
    const link = renderOfficialLink(card);
    if (link) item.append(link);
    item.append(renderPrintings(entry, badge, options));
  }
  return item;
}

// Nur die Drucke mit −/+, ohne Kartenkopf und ohne Vorschaubilder.
// Für die Großansicht im Sammelordner (dort ist das Bild ja schon groß zu sehen).
//   options = { quantities, source, onChange } wie bei renderCardItem
// Link "Auf Curiosa ansehen (FAQ)": öffnet die offizielle Kartenseite in einem neuen Tab.
// rel="noopener": Die fremde Seite bekommt keinen Zugriff auf unsere App-Seite.
function renderOfficialLink(card) {
  const url = officialCardUrl(card);
  if (!url) return null;
  const link = make('a', 'official-link', 'Auf Curiosa ansehen (FAQ) ↗');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

// Welcher Druck liefert das Vorschaubild in der Liste? Ein Druck, den ich besitze (in der
// Sammlung also immer ein eigener), sonst der erste (Drucke sind schon sortiert).
function listPreviewPrinting(printings, quantities) {
  return printings.find((printing) => (quantities?.get(printing.id) ?? 0) > 0) ?? printings[0] ?? null;
}

export function renderPrintingPanel(entry, options) {
  return renderPrintings(entry, null, { ...options, thumbs: false });
}

// Liste der Drucke einer Karte mit −/+ Buttons.
// badge  = Besitz-Anzeige im Kartenkopf, wird nach jeder Änderung aktualisiert (oder null).
// thumbs = Vorschaubild links in jeder Zeile zeigen
function renderPrintings(entry, badge, {
  quantities, source, onChange, changeFn, renderExtra, editable = true, thumbs = true,
}) {
  const container = make('div', 'printing-panel');
  const list = make('ul', 'printing-list');
  // role="alert": Fehlermeldungen werden von Screenreadern sofort vorgelesen
  const errorEl = make('p', 'error');
  errorEl.setAttribute('role', 'alert');

  let hasPrice = false;   // hat mindestens ein Druck einen Preis? → Quellenhinweis darunter
  for (const printing of entry.printings) {
    const row = make('li', 'printing-row');

    const label = printingLabel(printing);
    const info = make('div', 'printing-info');
    info.append(
      make('div', 'printing-title', label),
      make('div', 'printing-sub', printingSubText(printing))
    );
    // Preis (Cardmarket-Trend), nur wenn es einen gibt
    const price = getPriceOf(printing.id);
    if (price !== null) {
      info.append(make('div', 'printing-price', formatEuro(price)));
      hasPrice = true;
    }

    const minus = make('button', 'qty-button', '−');
    const qty = make('span', 'qty');
    const plus = make('button', 'qty-button', '+');
    minus.type = plus.type = 'button';
    minus.setAttribute('aria-label', `Eins weniger: ${label}`);
    plus.setAttribute('aria-label', `Eins mehr: ${label}`);

    const showQuantity = (q) => {
      qty.textContent = q;
      minus.disabled = q === 0;
    };
    showQuantity(quantities.get(printing.id) ?? 0);

    // Neue Anzahl in dieser Zeile, im Kartenkopf und in der Ansicht eintragen
    const showResult = (newQuantity) => {
      if (newQuantity === 0) {
        quantities.delete(printing.id);
      } else {
        quantities.set(printing.id, newQuantity);
      }
      showQuantity(newQuantity);
      if (badge) updateOwnedBadge(badge, countOwned(entry.printings, quantities));
      errorEl.textContent = '';
      onChange?.();
    };

    // Speichern ohne eigene changeFn: Gesamt-Anzahl plus passendes „Rückgängig“
    const save = async (delta) => {
      const { total, undo } = await changeQuantityWithUndo(printing.id, delta);
      return { quantity: total, undo: () => undoQuantityChange(printing.id, undo) };
    };

    // Speichert die Änderung und aktualisiert danach nur die betroffenen Anzeigen
    // (kein Neuaufbau der ganzen Liste → Scrollposition bleibt, schnelles Tippen klappt).
    const change = async (delta) => {
      try {
        const { quantity, undo } = changeFn ? await changeFn(printing, delta) : await save(delta);
        showResult(quantity);
        // Signal an andere Ansichten; source sagt, wer geändert hat
        window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source } }));
        const sign = delta > 0 ? '+1' : '−1';
        showUndoToast(`${sign} ${entry.card.name} · ${label} (jetzt ${quantity})`, async () => {
          try {
            showResult(await undo());
            // Auch die eigene Ansicht lädt neu (source 'undo'): Die Zeile kann inzwischen neu gebaut sein.
            window.dispatchEvent(new CustomEvent('collection-changed', { detail: { source: 'undo' } }));
          } catch (error) {
            console.error('Rückgängig fehlgeschlagen:', error);
            errorEl.textContent = `Rückgängig fehlgeschlagen: ${error.message}`;
          }
        });
      } catch (error) {
        console.error('Sammlung konnte nicht geändert werden:', error);
        errorEl.textContent = `Speichern fehlgeschlagen: ${error.message}`;
      }
    };
    minus.addEventListener('click', () => change(-1));
    plus.addEventListener('click', () => change(+1));

    const controls = make('div', 'qty-controls');
    if (editable) {
      controls.append(minus, qty, plus);
    } else {
      controls.append(qty);
    }
    if (thumbs) row.append(renderPrintingThumb(printing, label, entry.card.name));
    row.append(info, controls);
    const extra = renderExtra?.(printing);
    if (extra) row.append(extra);
    list.append(row);
  }

  container.append(list);
  if (hasPrice) {
    const date = priceDateText();
    container.append(make('p', 'price-note', `Preise: Cardmarket-Trend${date ? `, Stand ${date}` : ''}`));
  }
  if (editable) {
    // Gesperrt: Die Anzahlen sind zu sehen, −/+ blendet CSS aus (Klasse qty-locked)
    const locked = unlockedCardId !== entry.card.id;
    container.classList.toggle('qty-locked', locked);
    const unlock = make('button', 'qty-unlock', 'Anzahl ändern');
    unlock.type = 'button';
    unlock.hidden = !locked;
    unlock.addEventListener('click', () => {
      unlockedCardId = entry.card.id;
      container.classList.remove('qty-locked');
      unlock.hidden = true;
    });
    container.append(unlock);
  }
  container.append(errorEl);
  return container;
}

// ===== Hinweis „Rückgängig“ =====
// Nach jedem −/+ erscheint unten kurz, was sich geändert hat, mit „Rückgängig“.
// Ein neuer Hinweis ersetzt den alten.
const UNDO_SECONDS = 6;
let undoToast = null;
let undoTimer = null;

function hideUndoToast() {
  clearTimeout(undoTimer);
  undoToast?.remove();
  undoToast = null;
}

function showUndoToast(text, undo) {
  hideUndoToast();
  const toast = make('div', 'undo-toast');
  toast.setAttribute('role', 'status');
  const button = make('button', 'undo-button', 'Rückgängig');
  button.type = 'button';
  button.addEventListener('click', () => {
    hideUndoToast();
    undo();
  });
  toast.append(make('span', 'undo-text', text), button);
  // Ist gerade die Großansicht offen (<dialog>), muss der Hinweis darin liegen,
  // sonst liegt er unter ihr und ist nicht antippbar.
  (document.querySelector('dialog[open]') ?? document.body).append(toast);
  undoToast = toast;
  undoTimer = setTimeout(hideUndoToast, UNDO_SECONDS * 1000);
}
