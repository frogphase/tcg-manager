// imageViewer.js – Großansicht eines Kartenbilds über der ganzen Seite.
//
// Nutzt <dialog>: ein eingebautes HTML-Element für Überlagerungen. showModal() legt es über
// die Seite, sperrt den Rest der Seite für die Bedienung, und die Esc-Taste schließt es.
// Schließen geht außerdem per ✕, durch Antippen und mit der Zurück-Taste des Handys.

// Eigener kleiner Helfer statt make() aus cardList.js, weil cardList.js diese Datei importiert
// (so entsteht kein Kreis-Import). Text immer per textContent → Schutz vor XSS.
function make(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

let dialog = null;
let imageEl = null;
let captionEl = null;
let statusEl = null;
let controlsEl = null;          // Platz für optionale Bedienelemente (z. B. −/+ im Sammelordner)
let historyEntryAdded = false;  // haben wir beim Öffnen einen Verlaufseintrag angelegt?
let loadId = 0;                 // welches Öffnen ist das aktuelle? (verwirft späte Antworten älterer Bilder)

// Baut das Dialog-Element beim ersten Öffnen (danach wird es wiederverwendet).
function ensureDialog() {
  if (dialog) return;

  dialog = make('dialog', 'image-viewer');
  dialog.setAttribute('aria-label', 'Kartenbild');

  const closeButton = make('button', 'image-viewer-close', '✕');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Bild schließen');

  imageEl = document.createElement('img');
  imageEl.className = 'image-viewer-img';
  imageEl.crossOrigin = 'anonymous';   // wie bei den Vorschaubildern, wichtig für den Offline-Speicher
  imageEl.alt = '';

  // Bild lädt nicht (z. B. offline und nie angesehen): ausblenden statt kaputtes Bildsymbol
  imageEl.addEventListener('error', () => {
    imageEl.hidden = true;
  });

  captionEl = make('p', 'image-viewer-caption');
  statusEl = make('p', 'image-viewer-status');
  statusEl.setAttribute('role', 'status');
  controlsEl = make('div', 'image-viewer-controls');

  dialog.append(closeButton, imageEl, captionEl, statusEl, controlsEl);
  document.body.append(dialog);

  // Antippen im Dialog schließt ihn – außer in den Bedienelementen (dort wird z. B. −/+ gedrückt)
  dialog.addEventListener('click', (event) => {
    if (!controlsEl.contains(event.target)) closeImageViewer();
  });
  // Esc-Taste: Der Browser schließt den Dialog selbst; wir räumen nur den Verlauf auf
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeImageViewer();
  });
}

// Zurück-Taste: Der Browser springt zum Eintrag vor dem Öffnen → Dialog schließen.
window.addEventListener('popstate', () => {
  if (dialog?.open) {
    historyEntryAdded = false;   // der Eintrag ist durch "Zurück" schon weg
    dialog.close();
  }
});

// Öffnet die Großansicht.
//   smallUrl = schon geladenes Vorschaubild (wird sofort gezeigt)
//   largeUrl = großes Bild (ersetzt das kleine, sobald es geladen ist)
//   caption  = Beschriftung unter dem Bild, z. B. "Apprentice Wizard – Alpha · Foil"
//   controls = optional: Element mit Bedienelementen unter dem Bild (z. B. Drucke mit −/+)
// Ohne Bildadressen (Karte ohne Bild) erscheinen nur Beschriftung und Bedienelemente.
export function openImageViewer({ smallUrl, largeUrl, caption, controls = null }) {
  ensureDialog();
  const thisLoad = ++loadId;

  captionEl.textContent = caption;
  controlsEl.replaceChildren(...(controls ? [controls] : []));
  controlsEl.hidden = !controls;
  dialog.classList.toggle('has-controls', Boolean(controls));

  if (smallUrl) {
    imageEl.hidden = false;
    imageEl.src = smallUrl;
    imageEl.classList.add('is-preview');
  } else {
    imageEl.hidden = true;
    imageEl.removeAttribute('src');
  }

  if (largeUrl) {
    statusEl.textContent = 'Lade großes Bild …';
    // Großes Bild separat laden; erst wenn es fertig ist, austauschen (kein leerer Zwischenzustand)
    const large = new Image();
    large.crossOrigin = 'anonymous';
    large.addEventListener('load', () => {
      if (!dialog.open || thisLoad !== loadId) return;  // inzwischen geschlossen/anderes Bild
      imageEl.hidden = false;
      imageEl.src = largeUrl;
      imageEl.classList.remove('is-preview');
      statusEl.textContent = '';
    });
    large.addEventListener('error', () => {
      if (thisLoad !== loadId) return;
      // Kein stiller Fehler: Das kleine Bild (falls vorhanden) bleibt stehen, mit Hinweis
      statusEl.textContent = navigator.onLine === false
        ? 'Offline: großes Bild noch nicht gespeichert.'
        : 'Großes Bild konnte nicht geladen werden.';
    });
    large.src = largeUrl;
  } else {
    statusEl.textContent = 'Für diese Karte gibt es kein Bild.';
  }

  if (!dialog.open) {
    // Verlaufseintrag ohne neue Adresse: "Zurück" schließt dann nur das Bild
    history.pushState({ imageViewer: true }, '');
    historyEntryAdded = true;
    dialog.showModal();
  }
}

export function closeImageViewer() {
  if (!dialog?.open) return;
  dialog.close();
  if (historyEntryAdded) {
    historyEntryAdded = false;
    history.back();   // eigenen Verlaufseintrag wieder entfernen
  }
}
