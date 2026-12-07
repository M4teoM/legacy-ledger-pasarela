// Tasa Representativa del Mercado (TRM) published by Superfinanciera on datos.gov.co.
const TRM_URL =
  'https://www.datos.gov.co/resource/32sa-8pi3.json?$limit=1&$order=vigenciadesde%20DESC';
const TTL_MS = 60 * 60 * 1000;

let cache = null;

export async function getTrm() {
  if (cache && Date.now() - cache.fetchedAt < TTL_MS) return cache;
  try {
    const res = await fetch(TRM_URL, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const [row] = await res.json();
    const value = Number(row.valor);
    if (!(value > 0)) throw new Error('TRM inválida');
    cache = {
      value,
      validFrom: row.vigenciadesde.slice(0, 10),
      validTo: row.vigenciahasta.slice(0, 10),
      source: 'Superintendencia Financiera de Colombia (datos.gov.co)',
      fetchedAt: Date.now(),
      live: true,
    };
  } catch (err) {
    if (cache) return { ...cache, live: false };
    const fallback = Number(process.env.TRM_FALLBACK || 3500);
    console.warn(`No se pudo leer la TRM (${err.message}); usando respaldo ${fallback}`);
    return {
      value: fallback,
      validFrom: null,
      validTo: null,
      source: 'Valor de respaldo (sin conexión a datos.gov.co)',
      fetchedAt: Date.now(),
      live: false,
    };
  }
  return cache;
}

/** Pesos -> USDC with 2 decimals, rounding down so the foundation never gets less than shown. */
export function copToUsdc(cop, trm) {
  const cents = Math.floor((cop / trm) * 100);
  return (cents / 100).toFixed(2);
}
