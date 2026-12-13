// stats.js – reine Zählfunktionen. Kein Zugriff auf Anzeige oder Speicher.

// Macht aus den Sammlungseinträgen eine Nachschlagetabelle: printing_id → Anzahl.
export function quantitiesByPrinting(collectionEntries) {
  const quantities = new Map();
  for (const entry of collectionEntries) {
    quantities.set(entry.printing_id, (quantities.get(entry.printing_id) ?? 0) + entry.quantity);
  }
  return quantities;
}

// Wie viele Exemplare einer Karte besitze ich insgesamt (über alle ihre Drucke)?
export function countOwned(printings, quantities) {
  return printings.reduce((sum, printing) => sum + (quantities.get(printing.id) ?? 0), 0);
}

// Gesamtzahl aller Exemplare in der Sammlung.
export function totalCopies(quantities) {
  let sum = 0;
  for (const quantity of quantities.values()) sum += quantity;
  return sum;
}

// Wie viele Exemplare stecken in diesen Karten (z. B. nur in den gefilterten)?
export function countCopies(entries, quantities) {
  return entries.reduce((sum, entry) => sum + countOwned(entry.printings, quantities), 0);
}

// Wie viele verschiedene Karten besitze ich (mindestens ein Exemplar)?
export function countOwnedCards(entries, quantities) {
  return entries.filter((entry) => countOwned(entry.printings, quantities) > 0).length;
}

// Sammlungseinträge, deren Druck in den Kartendaten nicht (mehr) vorkommt.
// Liefert die Liste der betroffenen printing_ids.
export function findUnknownPrintings(entries, quantities) {
  const known = new Set();
  entries.forEach((entry) => entry.printings.forEach((p) => known.add(p.id)));
  return [...quantities.keys()].filter((printingId) => !known.has(printingId));
}
