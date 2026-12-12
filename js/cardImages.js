// cardImages.js – einzige Stelle, die weiß, woher die Kartenbilder kommen.
//
// Zurzeit: Kairos Archive (Fan-Projekt), das die Bilder selbst hostet und das Einbinden
// mit Nennung von Erik's Curiosa erlaubt. Soll die Quelle später wechseln
// (z. B. selbst gehostete Bilder), muss nur diese Datei angepasst werden.

const IMAGE_BASE_URL = 'https://api.kairosarchive.net/images/';

// Verfügbare Größen (Breite in Pixeln):
//   small  146 px, ca. 10 KB  → Vorschaubild in Listen
//   normal 488 px, ca. 70 KB
//   large  672 px, ca. 100 KB → Großansicht, Kartentext gut lesbar
const SIZES = ['small', 'normal', 'large'];

// Liefert die Bildadresse eines Drucks oder null, wenn es kein Bild gibt.
// printing.image ist das Bild-Kürzel aus cardImport.js, z. B. "P000001.daebc5e78333".
export function imageUrl(printing, size = 'small') {
  if (!printing?.image || !SIZES.includes(size)) return null;
  return `${IMAGE_BASE_URL}${printing.image}.${size}.webp`;
}

// Hinweis für die Optionen-Ansicht (Pflicht laut Kairos und Community-Use-Policy)
export const IMAGE_CREDIT = "Kartenbilder © Erik's Curiosa Limited, bereitgestellt über Kairos Archive.";
