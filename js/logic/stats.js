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
