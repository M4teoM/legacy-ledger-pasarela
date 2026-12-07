// Pre-demo check: everything a live donation and a supplier payment depend on,
// tested against the real services, so a failure shows up before the audience.
import { Keypair } from '@stellar/stellar-sdk';
import { anchorQuote } from './costs.mjs';
import { MAX_COP } from './config.mjs';
import { payoutQuote } from './offramp.mjs';
import { buyUsdc, quoteXlmForUsdc, soroban, usdcBalance, xlmBalance } from './stellar.mjs';
import { getTrm } from './trm.mjs';

const MIN_XLM = 200;

// A failed check breaks the live demo; a warning only removes a fallback or an optional step.
async function check(key, label, fn, { warnOnly = false } = {}) {
  const started = Date.now();
  let res;
  try {
    const { ok = true, detail } = await fn();
    res = { ok, detail };
  } catch (err) {
    res = { ok: false, detail: err.message };
  }
  const level = res.ok ? 'ok' : warnOnly ? 'warn' : 'fail';
  return { key, label, ok: res.ok, level, detail: res.detail, ms: Date.now() - started };
}

/**
 * Keeps a small USDC float so a donation still goes through if the DEX has no
 * liquidity during the demo. Bought once at startup when the gateway holds none.
 */
export async function ensureFloat(state, usdc = process.env.FLOAT_USDC || '20') {
  if (!state.platform?.secret || !(Number(usdc) > 0)) return null;
  const held = Number(await usdcBalance(state.platform.publicKey));
  if (held > 0) return null;
  const buy = await buyUsdc(Keypair.fromSecret(state.platform.secret), Number(usdc).toFixed(2));
  console.log(`Inventario de ${usdc} USDC comprado para la demo: ${buy.hash}`);
  return buy.hash;
}

export async function preflight(state, { canPay }) {
  const trm = await getTrm();
  const maxUsdc = (MAX_COP / trm.value).toFixed(2);
  const checks = await Promise.all([
    check('rpc', 'Red Stellar (RPC)', async () => {
      const l = await soroban.getLatestLedger();
      return { detail: `ledger ${l.sequence}` };
    }),
    check('xlm', 'Saldo de la pasarela para comprar USDC', async () => {
      const xlm = Number(await xlmBalance(state.platform.publicKey));
      return { ok: xlm >= MIN_XLM, detail: `${xlm.toFixed(0)} XLM${xlm < MIN_XLM ? ' · corre npm run topup' : ''}` };
    }),
    check('dex', 'Liquidez para la donación máxima', async () => {
      const q = await quoteXlmForUsdc(maxUsdc);
      return { detail: `${maxUsdc} USDC por ${Number(q.xlm).toFixed(0)} XLM` };
    }),
    check('float', 'Inventario de USDC (respaldo del DEX)', async () => {
      const usdc = Number(await usdcBalance(state.platform.publicKey));
      return { ok: usdc > 0, detail: `${usdc.toFixed(2)} USDC${usdc > 0 ? '' : ' · corre npm run float'}` };
    }, { warnOnly: true }),
    check('trm', 'TRM oficial', async () => ({
      ok: trm.live !== false,
      detail: `${trm.value} (${trm.live === false ? 'respaldo' : 'en vivo'})`,
    }), { warnOnly: true }),
    check('vank-in', 'VANK: pesos por PSE → USDC', async () => {
      const q = await anchorQuote(100_000);
      return { ok: Boolean(q), detail: q ? `$100.000 = ${q.usdc} USDC` : 'sin respuesta, se usa la TRM' };
    }, { warnOnly: true }),
    check('vank-out', 'VANK: USDC → pesos por Bre-B', async () => {
      const q = await payoutQuote(50_000);
      return { ok: q.rateSource !== 'TRM', detail: `$50.000 = ${q.usdc} USDC${q.rateSource === 'TRM' ? ' (estimado con la TRM)' : ''}` };
    }, { warnOnly: true }),
    check('admins', 'Llaves de los dos admins (pagos a proveedores)', async () => ({
      ok: canPay(),
      detail: canPay() ? 'disponibles en este servidor' : 'no están: los pagos a proveedores se hacen en la demo local',
    }), { warnOnly: true }),
  ]);
  return {
    ok: checks.every((c) => c.level !== 'fail'),
    warnings: checks.filter((c) => c.level === 'warn').length,
    at: new Date().toISOString(),
    checks,
  };
}
