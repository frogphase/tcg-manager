// Edge Function "cardmarket-prices" – läuft auf dem Supabase-Server, nicht in der App.
//
// Warum es sie gibt: Cardmarket stellt jeden Tag öffentliche Preisdateien bereit, erlaubt aber
// Browsern nicht, sie von fremden Seiten zu laden (kein CORS-Header). Ein Server darf das.
// Diese Funktion holt deshalb die Sorcery-Produktliste und den Sorcery-Preisführer und reicht
// beides – auf die nötigen Felder gekürzt – an die App weiter. Die Zuordnung zu unseren Drucken
// macht die App selbst (js/logic/prices.js).
//
// Einrichtung: im Supabase-Dashboard unter "Edge Functions" anlegen, diesen Code einfügen und
// "Verify JWT" ausschalten (unser Publishable key ist kein JWT; die Daten sind ohnehin öffentlich).

// Sorcery hat bei Cardmarket die Spiel-Nummer 25 (geprüft am 18.12.2026).
const GAME_ID = 25;
const BASE = 'https://downloads.s3.cardmarket.com/productCatalog';
const PRODUCTS_URL = `${BASE}/productList/products_singles_${GAME_ID}.json`;
const PRICES_URL = `${BASE}/priceGuide/price_guide_${GAME_ID}.json`;

// Nur diese Seiten dürfen die Funktion aus dem Browser aufrufen: die App auf GitHub Pages
// und der lokale Testserver.
const ALLOWED_ORIGINS = ['https://frogphase.github.io', 'http://127.0.0.1:3000', 'http://localhost:3000'];

// Cardmarket erneuert die Dateien nur einmal am Tag. Solange diese Instanz der Funktion läuft,
// merken wir uns das Ergebnis eine Stunde lang, statt Cardmarket bei jedem Knopfdruck zu fragen.
const CACHE_MS = 60 * 60 * 1000;
let cached: { body: string; time: number } | null = null;

function corsHeaders(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
    'Vary': 'Origin',
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) headers['Access-Control-Allow-Origin'] = origin;
  return headers;
}

async function fetchJson(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`Cardmarket antwortet mit HTTP ${response.status}`);
  return response.json();
}

// Nimmt nur eine Zahl an, sonst null (schützt die App vor unerwarteten Werten).
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

async function buildBody(): Promise<string> {
  const [productFile, priceFile] = await Promise.all([fetchJson(PRODUCTS_URL), fetchJson(PRICES_URL)]);
  if (!Array.isArray(productFile?.products) || !Array.isArray(priceFile?.priceGuides)) {
    throw new Error('Die Dateien von Cardmarket haben ein unerwartetes Format.');
  }
  return JSON.stringify({
    createdAt: typeof priceFile.createdAt === 'string' ? priceFile.createdAt : null,
    products: productFile.products.map((p: Record<string, unknown>) => ({
      idProduct: num(p.idProduct),
      name: typeof p.name === 'string' ? p.name : null,
      idExpansion: num(p.idExpansion),
    })),
    prices: priceFile.priceGuides.map((p: Record<string, unknown>) => ({
      idProduct: num(p.idProduct),
      trend: num(p.trend),
      low: num(p.low),
      avg30: num(p.avg30),
      trendFoil: num(p['trend-foil']),
      lowFoil: num(p['low-foil']),
      avg30Foil: num(p['avg30-foil']),
    })),
  });
}

Deno.serve(async (request) => {
  const headers = corsHeaders(request.headers.get('Origin'));
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'GET') return new Response('Nur GET erlaubt', { status: 405, headers });

  try {
    if (!cached || Date.now() - cached.time > CACHE_MS) {
      cached = { body: await buildBody(), time: Date.now() };
    }
    return new Response(cached.body, {
      headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
    });
  } catch (error) {
    console.error(error);
    const message = error instanceof Error ? error.message : 'Unbekannter Fehler';
    return new Response(JSON.stringify({ error: message }), {
      status: 502,
      headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
});
