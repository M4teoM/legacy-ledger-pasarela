// Way out to pesos: VANK pays a supplier's Bre-B key in pesos for USDC it
// receives on Stellar. The quote is VANK's live SEP-38 price (read-only);
// the Bre-B payout itself is simulated, and VANK's receiving account is a
// testnet account created here.
import { Keypair } from '@stellar/stellar-sdk';
import { saveState } from './config.mjs';
import { ANCHOR } from './costs.mjs';
import { addUsdcTrustline, friendbot, toStroops } from './stellar.mjs';
import { getTrm } from './trm.mjs';

const TTL = 60 * 1000;
const cache = new Map();

/** USDC rounded up to the cent, so the supplier always gets at least the pesos owed. */
export function usdcCeil(value) {
  return (Math.ceil(Number(value) * 100 - 1e-9) / 100).toFixed(2);
}

/**
 * USDC the treasury must send so the supplier receives `cop` pesos by Bre-B,
 * VANK's fee included. Falls back to the TRM (no fee known) if VANK is down.
 */
export async function payoutQuote(cop) {
  const hit = cache.get(cop);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const trm = await getTrm();
  const params = new URLSearchParams({
    sell_asset: ANCHOR.usdc,
    buy_asset: 'iso4217:COP',
    buy_amount: String(cop),
    context: 'sep6',
    buy_delivery_method: 'breb',
    country_code: 'CO',
  });
  let value;
  try {
    const res = await fetch(`${ANCHOR.quoteServer}/price?${params}`, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    const usdc = Number(body.sell_amount);
    if (!(usdc > 0)) throw new Error('respuesta sin monto');
    const feeCop = body.fee?.asset === 'iso4217:COP' ? Number(body.fee.total) : null;
    value = {
      cop,
      usdc: usdcCeil(usdc),
      rate: Number((cop / usdc).toFixed(2)),
      feeCop,
      rateSource: ANCHOR.name,
      trm: trm.value,
      at: new Date().toISOString(),
    };
  } catch (err) {
    console.warn(`Sin cotización de salida de ${ANCHOR.name}: ${err.message}`);
    value = { cop, usdc: usdcCeil(cop / trm.value), rate: trm.value, feeCop: null, rateSource: 'TRM', trm: trm.value, at: new Date().toISOString() };
  }
  cache.set(cop, { at: Date.now(), value });
  return value;
}

export const usdcStroops = (usdc) => toStroops(usdc);

/** VANK's receiving account on testnet: created once, with a USDC trustline. */
let creating = null;
export function ensureOfframpAccount(state) {
  if (state.offramp?.publicKey) return Promise.resolve(state.offramp);
  // Startup and the first payout may ask at the same time: one account only.
  creating ??= (async () => {
    const kp = Keypair.random();
    await friendbot(kp.publicKey());
    await addUsdcTrustline(kp);
    state.offramp = { name: `${ANCHOR.name} (simulado en testnet)`, publicKey: kp.publicKey(), secret: kp.secret() };
    saveState(state);
    return state.offramp;
  })().finally(() => (creating = null));
  return creating;
}
