// A foundation pays a supplier in pesos from donations held in its Truway
// treasury: for each donation it draws from, admin 1 proposes a budget line
// and a payment, and admin 2 approves them. USDC goes to VANK, which pays the
// supplier's Bre-B key in pesos (simulated).
import { randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { feesXlm, xlmPriceCop } from './costs.mjs';
import { links, payouts } from './db.mjs';
import { ensureOfframpAccount, payoutQuote, usdcStroops } from './offramp.mjs';
import {
  DEFAULT_ACCOUNT,
  approve,
  fundsOf,
  hashHex,
  lineOf,
  lineRef,
  payAction,
  paymentEvents,
  paymentRef,
  propose,
  receiptRef,
  setBudgetAction,
} from './spend.mjs';
import { fromStroops, projectFundedEvents, txUrl } from './stellar.mjs';

export const PAYOUT_STEPS = [
  { key: 'budget', label: 'Presupuesto aprobado en Truway' },
  { key: 'propose', label: 'Pago propuesto por un admin de la fundación' },
  { key: 'approve', label: 'Pago aprobado por el otro admin: USDC al anchor' },
  { key: 'breb', label: 'Pesos enviados a la llave Bre-B del proveedor' },
];

const MIN_PAYOUT_COP = 10_000;
const MAX_PAYOUT_COP = 5_000_000;
const clean = (v, max) => String(v ?? '').trim().slice(0, max);

function newId() {
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = '';
  for (const b of randomBytes(8)) s += alphabet[b % alphabet.length];
  return `PG-${s.slice(0, 4)}-${s.slice(4, 8)}`;
}

/**
 * The foundation admins' keys: from the local state (`npm run setup`) or, on a
 * public server started without state, from FOUNDATION_ADMIN_SECRETS (testnet
 * secrets, comma separated, set in the host's environment, never in the repo).
 * Only keys that belong to the treasury's admins are used.
 */
export function adminKeypairs(state, env = process.env) {
  const fromEnv = (env.FOUNDATION_ADMIN_SECRETS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      try {
        return Keypair.fromSecret(s);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
  return state.foundation.admins
    .map((a) => (a.secret ? Keypair.fromSecret(a.secret) : fromEnv.find((k) => k.publicKey() === a.publicKey)))
    .filter(Boolean);
}

/** "fe 2201 " and "FE2201" are the same invoice: its hash is what the contract checks. */
export const normalizeInvoice = (v) => clean(v, 40).toUpperCase().replace(/\s+/g, '');

export function validatePayout({ supplier, taxId, brebKey, invoice, cop, account }) {
  if (!supplier) return 'Falta el nombre del proveedor';
  if (!/^[0-9]{5,12}(-[0-9])?$/.test(taxId)) return 'El NIT o la cédula del proveedor no es válido';
  if (brebKey.length < 3) return 'Falta la llave Bre-B del proveedor';
  if (!invoice) return 'Falta el número de la factura';
  if (!/^[0-9]{4,10}$/.test(account)) return 'La cuenta contable debe ser un código numérico del PUC';
  if (!Number.isInteger(cop) || cop < MIN_PAYOUT_COP || cop > MAX_PAYOUT_COP) {
    return `El pago debe estar entre $${MIN_PAYOUT_COP.toLocaleString('es-CO')} y $${MAX_PAYOUT_COP.toLocaleString('es-CO')}`;
  }
  return null;
}

/**
 * Splits `needed` stroops across the donations of a project that still hold
 * funds, oldest first, so each payment draws from donations that can cover it.
 */
export function allocate(sources, needed) {
  const parts = [];
  let left = needed;
  for (const s of sources) {
    if (left <= 0n) break;
    if (s.available <= 0n) continue;
    const take = s.available < left ? s.available : left;
    parts.push({ source: s.source, amountStroops: take });
    left -= take;
  }
  return left > 0n ? null : parts;
}

/** Donations of a campaign with what each one still holds in the treasury. */
export async function availableByDonation(state, projectHash) {
  const events = await projectFundedEvents(state.treasuryId, state.deployLedger);
  const sources = [...new Set(events.filter((e) => e.project === projectHash).map((e) => e.source))];
  const out = [];
  for (const source of sources) {
    out.push({ source, available: await fundsOf(state.treasuryId, projectHash, source) });
  }
  return out;
}

/**
 * An invoice backs a single payment: the contract rejects a reused receipt_hash,
 * so it is checked up front instead of failing after the budget is approved.
 */
async function invoiceUsed(state, invoice) {
  const first = hashHex(receiptRef(invoice, 1));
  if (payouts.all().some((x) => x.status !== 'failed' && x.parts[0]?.receiptHash === first)) return true;
  const events = await paymentEvents(state.treasuryId, state.deployLedger).catch(() => []);
  return events.some((e) => e.receiptHash === first);
}

// Proposals are signed by the same two admins: one payout at a time. The funds
// of each donation are read when the payout starts, so a second one waits.
let chain = Promise.resolve();
let running = false;

/** A payout cut short by a restart cannot resume: it is closed as failed. */
export function closeInterrupted() {
  for (const p of payouts.all()) {
    if (p.status === 'processing') payouts.update(p.id, { status: 'failed', error: 'interrumpido por un reinicio del servidor' });
  }
}

export async function startPayout(input, { state }) {
  if (running) {
    throw Object.assign(new Error('Hay otro pago en curso. Espera unos 30 segundos a que termine.'), { status: 409 });
  }
  // Taken before the first await, so two requests at once cannot both start.
  running = true;
  try {
    return await begin(input, state);
  } catch (e) {
    running = false;
    throw e;
  }
}

async function begin(input, state) {
  const p = {
    slug: clean(input.slug, 60),
    supplier: clean(input.supplier, 80),
    taxId: clean(input.taxId, 14),
    brebKey: clean(input.brebKey, 60),
    invoice: normalizeInvoice(input.invoice),
    concept: clean(input.concept, 140),
    account: clean(input.account || DEFAULT_ACCOUNT, 10),
    cop: Number(input.cop),
  };
  const link = links.get(p.slug);
  if (!link) throw Object.assign(new Error('Campaña no encontrada'), { status: 404 });
  const err = validatePayout(p);
  if (err) throw Object.assign(new Error(err), { status: 400 });
  if (await invoiceUsed(state, p.invoice)) {
    throw Object.assign(
      new Error(`La factura ${p.invoice} ya respalda otro pago. El contrato de Truway no deja usar un soporte dos veces: usa otro número de factura.`),
      { status: 409 },
    );
  }

  const quote = await payoutQuote(p.cop);
  const needed = usdcStroops(quote.usdc);
  const sources = await availableByDonation(state, link.projectHash);
  const parts = allocate(sources, needed);
  if (!parts) {
    const total = sources.reduce((a, s) => a + s.available, 0n);
    throw Object.assign(
      new Error(`La campaña tiene US$${fromStroops(total).slice(0, -5)} disponibles y este pago necesita US$${quote.usdc}`),
      { status: 400 },
    );
  }

  const id = newId();
  const record = payouts.add({
    id,
    ...p,
    linkTitle: link.title,
    projectHash: link.projectHash,
    lineHash: hashHex(lineRef(p.slug)),
    usdc: quote.usdc,
    rate: quote.rate,
    rateSource: quote.rateSource,
    feeCop: quote.feeCop,
    trm: quote.trm,
    parts: parts.map((part, i) => ({
      source: part.source,
      usdc: fromStroops(part.amountStroops),
      receiptHash: hashHex(receiptRef(p.invoice, i + 1)),
      reference: hashHex(paymentRef(id, i + 1)),
      txs: {},
    })),
    status: 'processing',
    step: 'budget',
    createdAt: new Date().toISOString(),
  });
  chain = chain.then(() => run(id, state)).catch(() => {}).finally(() => (running = false));
  return record;
}

async function run(id, state) {
  const [admin1, admin2] = adminKeypairs(state);
  const p = payouts.get(id);
  const treasury = state.treasuryId;
  const save = (patch) => payouts.update(id, patch);
  try {
    const offramp = await ensureOfframpAccount(state);
    save({ to: offramp.publicKey, toName: offramp.name });

    for (const [i, part] of p.parts.entries()) {
      const amount = usdcStroops(part.usdc);
      const project = Buffer.from(p.projectHash, 'hex');
      const line = Buffer.from(p.lineHash, 'hex');
      const source = Buffer.from(part.source, 'hex');
      const setTx = (k, v) => {
        p.parts[i].txs[k] = v;
        save({ parts: p.parts });
      };

      // 1. Budget line for this donation: whatever it already paid plus this payment.
      save({ step: 'budget' });
      const existing = await lineOf(treasury, p.projectHash, p.lineHash, part.source);
      const budget = (existing?.paid ?? 0n) + amount;
      const b = await propose(admin1, treasury, setBudgetAction({
        project, line, source, account: p.account, currency: 'USDC', amountStroops: budget,
      }));
      setTx('budgetProposal', b.hash);
      setTx('budgetApproval', (await approve(admin2, treasury, b.id)).hash);

      // 2. Payment with its supporting document, proposed by one admin…
      save({ step: 'propose' });
      const pay = await propose(admin1, treasury, payAction({
        project, line, source, to: offramp.publicKey, account: p.account, amountStroops: amount,
        receiptHash: Buffer.from(part.receiptHash, 'hex'), reference: Buffer.from(part.reference, 'hex'),
      }));
      setTx('payProposal', pay.hash);
      p.parts[i].proposalId = pay.id;

      // 3. …and executed when the other approves: USDC leaves the treasury.
      save({ step: 'approve' });
      const ok = await approve(admin2, treasury, pay.id);
      setTx('payApproval', ok.hash);
      p.parts[i].ledger = ok.ledger;
      save({ parts: p.parts });
    }

    // 4. VANK pays the supplier's Bre-B key in pesos. SIMULATED.
    save({ step: 'breb' });
    await new Promise((r) => setTimeout(r, 1200));
    save({ status: 'done', step: 'done', brebAt: new Date().toISOString(), completedAt: new Date().toISOString() });
    console.log(`Pago ${id}: $${p.cop} a ${p.supplier} = ${p.usdc} USDC en ${p.parts.length} parte(s)`);
    await settlePayoutFees(id).catch((e) => console.warn(`Costo de red de ${id}: ${e.message}`));
  } catch (e) {
    console.error(`Pago ${id} falló:`, e);
    save({ status: 'failed', error: e.message });
  }
}

/** What the network really charged for every transaction of a payout, in XLM and pesos. */
export async function settlePayoutFees(id) {
  const p = payouts.get(id);
  if (!p || p.status !== 'done' || p.networkFeeXlm != null) return p;
  const hashes = p.parts.flatMap((part) => Object.values(part.txs));
  const [xlm, xlmCop] = await Promise.all([feesXlm(hashes), xlmPriceCop()]);
  if (!(xlm > 0)) return p;
  return payouts.update(id, {
    networkFeeXlm: Number(xlm.toFixed(7)),
    networkFeeCop: xlmCop ? Math.max(1, Math.round(xlm * xlmCop)) : null,
    networkTxs: hashes.length,
  });
}

/**
 * Cost of paying a supplier: VANK's fee for the Bre-B payout (inside the USDC
 * sent) and the network fees of the budget and payment transactions.
 */
export function payoutCost(p) {
  const anchor = p.feeCop != null ? Math.round(p.feeCop) : null;
  const network = p.networkFeeCop ?? null;
  const total = (anchor ?? 0) + (network ?? 0);
  return {
    anchorFeeCop: anchor,
    networkFeeCop: network,
    networkFeeXlm: p.networkFeeXlm ?? null,
    networkTxs: p.networkTxs ?? null,
    totalCop: anchor != null || network != null ? total : null,
    totalPct: anchor != null || network != null ? Number(((total / p.cop) * 100).toFixed(2)) : null,
  };
}

export function publicPayout(p, { withPersonal = true } = {}) {
  if (!p) return null;
  return {
    id: p.id,
    slug: p.slug,
    linkTitle: p.linkTitle,
    supplier: p.supplier,
    // The supplier's tax id and Bre-B key stay with the foundation.
    taxId: withPersonal ? p.taxId : null,
    brebKey: withPersonal ? p.brebKey.replace(/^(.{2}).*(.{2})$/, '$1•••$2') : null,
    invoice: p.invoice,
    concept: p.concept,
    account: p.account,
    cop: p.cop,
    usdc: p.usdc,
    rate: p.rate,
    rateSource: p.rateSource,
    feeCop: p.feeCop,
    cost: payoutCost(p),
    to: p.to || null,
    toName: p.toName || null,
    status: p.status,
    step: p.step,
    error: p.status !== 'failed'
      ? null
      : p.parts.some((part) => part.txs.payApproval)
        ? 'El pago quedó incompleto: una parte salió de la tesorería y el resto sigue en ella. Cada parte pagada aparece en Pagos de la fundación.'
        : 'No se pudo completar el pago. Los fondos siguen en la tesorería.',
    parts: p.parts.map((part) => ({
      source: part.source,
      usdc: part.usdc,
      receiptHash: part.receiptHash,
      proposalId: part.proposalId ?? null,
      txs: Object.fromEntries(Object.entries(part.txs).map(([k, h]) => [k, { hash: h, url: txUrl(h) }])),
    })),
    createdAt: p.createdAt,
    completedAt: p.completedAt || null,
  };
}
