// Real prices and costs: VANK's peso quote (SEP-38), the XLM price and the
// network fee each donation actually paid.
import { horizon } from './stellar.mjs';
import { getTrm } from './trm.mjs';

// VANK, a Colombian Stellar anchor: pesos in by PSE, USDC out (and back by Bre-B).
// Production quote server, read-only: asking for a price moves no money.
export const ANCHOR = {
  name: 'VANK',
  url: 'https://vank.co/en/anchor-stellar',
  quoteServer: process.env.ANCHOR_QUOTE_SERVER || 'https://anchor.thisisvank.com/sep38',
  usdc: 'stellar:USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
  // VANK's integration guide: "the deposit fee is 1,785 and it is deducted
  // before converting". Its SEP-38 quote reports no fee, so it is kept apart.
  depositFeeCop: Number(process.env.ANCHOR_DEPOSIT_FEE_COP || 1785),
};

// Published by Nequi for Wompi, its payment gateway (+ IVA):
// https://ayuda.nequi.com.co/hc/es/articles/38968957037069-Tarifas-de-la-app-Nequi-Negocios
export const CARD_GATEWAY_REFERENCE = {
  name: 'Wompi',
  source: 'https://ayuda.nequi.com.co/hc/es/articles/38968957037069-Tarifas-de-la-app-Nequi-Negocios',
  rates: [
    { method: 'Nequi o Bancolombia', pct: 1.5 },
    { method: 'Tarjeta', pct: 1.99 },
    { method: 'PSE desde otros bancos', pct: 2.69 },
  ],
  iva: 0.19,
};

const QUOTE_TTL = 60 * 1000;
const XLM_TTL = 10 * 60 * 1000;
const quoteCache = new Map();
let xlmCache = null;

/** VANK's indicative price for selling `cop` pesos by PSE for USDC (SEP-38 GET /price). */
export async function anchorQuote(cop) {
  const hit = quoteCache.get(cop);
  if (hit && Date.now() - hit.at < QUOTE_TTL) return hit.value;
  const params = new URLSearchParams({
    sell_asset: 'iso4217:COP',
    buy_asset: ANCHOR.usdc,
    sell_amount: String(cop),
    context: 'sep6',
    sell_delivery_method: 'bank_transfer',
    country_code: 'CO',
  });
  try {
    const res = await fetch(`${ANCHOR.quoteServer}/price?${params}`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const price = Number(body.price);
    const usdc = Number(body.buy_amount);
    if (!(price > 0) || !(usdc > 0)) throw new Error('respuesta sin precio');
    const value = {
      anchor: ANCHOR.name,
      price,
      usdc: (Math.floor(usdc * 100) / 100).toFixed(2),
      feeCop: Number(body.fee?.total || 0),
      at: new Date().toISOString(),
    };
    quoteCache.set(cop, { at: Date.now(), value });
    return value;
  } catch (err) {
    console.warn(`Sin cotización de ${ANCHOR.name}: ${err.message}`);
    return null;
  }
}

async function coingeckoXlmCop() {
  const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=stellar&vs_currencies=cop', {
    signal: AbortSignal.timeout(6000),
  });
  if (!res.ok) throw new Error(`CoinGecko HTTP ${res.status}`);
  const body = await res.json();
  return Number(body?.stellar?.cop);
}

// CoinGecko often rejects requests from cloud hosts; Kraken's XLM/USD times the TRM does not.
async function krakenXlmCop() {
  const res = await fetch('https://api.kraken.com/0/public/Ticker?pair=XLMUSD', { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`Kraken HTTP ${res.status}`);
  const body = await res.json();
  const ticker = Object.values(body?.result || {})[0];
  const usd = Number(ticker?.c?.[0]);
  const trm = await getTrm();
  return usd * trm.value;
}

/** XLM price in pesos, used to express network fees in pesos. */
export async function xlmPriceCop() {
  if (xlmCache && Date.now() - xlmCache.at < XLM_TTL) return xlmCache.value;
  for (const source of [coingeckoXlmCop, krakenXlmCop]) {
    try {
      const value = await source();
      if (!(value > 0)) throw new Error('sin precio');
      xlmCache = { at: Date.now(), value };
      return value;
    } catch (err) {
      console.warn(`Sin precio de XLM (${source.name}): ${err.message}`);
    }
  }
  return xlmCache?.value ?? null;
}

/** Fee actually charged by the network for each transaction, in XLM. */
export async function feesXlm(hashes) {
  let stroops = 0;
  for (const h of hashes) {
    for (let i = 0; i < 5; i++) {
      try {
        const tx = await horizon.transactions().transaction(h).call();
        stroops += Number(tx.fee_charged);
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }
  return stroops / 1e7;
}

/** What a card/PSE gateway would charge for `cop`, per method, IVA included. */
export function gatewayCosts(cop) {
  return CARD_GATEWAY_REFERENCE.rates.map((r) => ({
    method: r.method,
    pct: r.pct,
    cop: Math.round(cop * (r.pct / 100) * (1 + CARD_GATEWAY_REFERENCE.iva)),
  }));
}

/**
 * Cost of receiving `cop` pesos by each route, IVA included: this gateway
 * (VANK's fixed PSE fee + its spread over the TRM + the Stellar network fee)
 * versus a percentage card/PSE gateway.
 */
export function costTable(amounts, { spreadPct, networkFeeCop }) {
  return amounts.map((cop) => {
    const spreadCop = Math.round(cop * (Math.max(0, spreadPct) / 100));
    const ours = ANCHOR.depositFeeCop + spreadCop + (networkFeeCop || 0);
    return { cop, ours, oursPct: Number(((ours / cop) * 100).toFixed(2)), gateway: gatewayCosts(cop) };
  });
}
