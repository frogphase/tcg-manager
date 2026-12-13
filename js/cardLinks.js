// cardLinks.js – einzige Stelle, die Adressen zu offiziellen Kartenseiten baut.
//
// Ziel: curiosa.io, die offizielle Kartendatenbank von Erik's Curiosa (gekauft 2022).
// Dort hat jede Karte eine eigene Seite mit FAQ. Wir verlinken nur und übernehmen
// keine Texte. Ändert sich das Adressformat, muss nur diese Datei angepasst werden.

const CURIOSA_CARD_URL = 'https://curiosa.io/cards/';

// Liefert die Adresse der Kartenseite oder null, wenn die Karte kein Kürzel hat.
// card.slug kommt aus der offiziellen API (z. B. "apprentice_wizard").
export function officialCardUrl(card) {
  // Nur einfache Kürzel zulassen, damit aus fremden Daten keine andere Adresse entsteht
  if (typeof card?.slug !== 'string' || !/^[a-z0-9_-]+$/i.test(card.slug)) return null;
  return CURIOSA_CARD_URL + encodeURIComponent(card.slug);
}
