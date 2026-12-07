// Pre-demo check: everything a live donation and a supplier payment depend on,
// tested against the real services, so a failure shows up before the audience.
import { anchorQuote } from './costs.mjs';
import { MAX_COP } from './config.mjs';
import { payoutQuote } from './offramp.mjs';
import { quoteXlmForUsdc, soroban, usdcBalance, xlmBalance } from './stellar.mjs';
import { getTrm } from './trm.mjs';

const MIN_XLM = 200;

async function check(key, label, fn) {
  const started = Date.now();
  try {
    const { ok = true, detail } = await fn();
    return { key, label, ok, detail, ms: Date.now() - started };
  } catch (err) {
    return { key, label, ok: false, detail: err.message, ms: Date.now() - started };
  }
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
    }),
    check('trm', 'TRM oficial', async () => ({ ok: trm.live !== false, detail: `${trm.value} (${trm.live === false ? 'respaldo' : 'en vivo'})` })),
    check('vank-in', 'VANK: pesos por PSE → USDC', async () => {
      const q = await anchorQuote(100_000);
      return { ok: Boolean(q), detail: q ? `$100.000 = ${q.usdc} USDC` : 'sin respuesta, se usa la TRM' };
    }),
    check('vank-out', 'VANK: USDC → pesos por Bre-B', async () => {
      const q = await payoutQuote(50_000);
      return { ok: q.rateSource !== 'TRM', detail: `$50.000 = ${q.usdc} USDC${q.rateSource === 'TRM' ? ' (estimado con la TRM)' : ''}` };
    }),
    check('admins', 'Llaves de los dos admins (pagos a proveedores)', async () => ({
      ok: canPay(),
      detail: canPay() ? 'disponibles en este servidor' : 'no están: aquí no se pueden hacer pagos',
    })),
  ]);
  return { ok: checks.every((c) => c.ok), at: new Date().toISOString(), checks };
}
