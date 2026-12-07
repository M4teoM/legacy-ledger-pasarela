// Donation flow: pesos (simulated collection) -> TRM -> USDC on the Stellar DEX
// -> Truway fund() into the foundation's treasury.
import { randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { MIN_COP, MAX_COP } from './config.mjs';
import { donations, links } from './db.mjs';
import { buyUsdc, fundTreasury, hashId, toStroops, txUrl } from './stellar.mjs';
import { copToUsdc, getTrm } from './trm.mjs';

export const PAYMENT_METHODS = {
  pse: 'PSE',
  nequi: 'Nequi',
  card: 'Tarjeta',
};

export const STEPS = [
  { key: 'collect', label: 'Pago en pesos aprobado' },
  { key: 'convert', label: 'Pesos convertidos a dólares digitales' },
  { key: 'record', label: 'Donación registrada en Truway' },
];

/** Opaque identifiers whose SHA-256 goes on-chain. Never personal data. */
export function projectRef(slug) {
  return `pasarela:proyecto:${slug}`;
}
export function sourceRef(donationId) {
  return `pasarela:donacion:${donationId}`;
}

function newId() {
  // 12 random bytes, base32-ish, grouped for reading aloud: e.g. LL-7K2D-9QX4-M3FA
  const alphabet = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  const bytes = randomBytes(12);
  let s = '';
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return `LL-${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}`;
}

export async function quote(cop) {
  const trm = await getTrm();
  return { cop, trm: trm.value, trmDate: trm.validFrom, trmSource: trm.source, usdc: copToUsdc(cop, trm.value) };
}

export function validateAmount(cop) {
  if (!Number.isInteger(cop)) return 'El monto debe ser un número entero de pesos';
  if (cop < MIN_COP) return `El monto mínimo es $${MIN_COP.toLocaleString('es-CO')}`;
  if (cop > MAX_COP) return `El monto máximo en esta demo es $${MAX_COP.toLocaleString('es-CO')}`;
  return null;
}

// One donation at a time: every on-chain step is signed by the same platform account.
let chain = Promise.resolve();

export async function startDonation({ slug, cop, method, displayName }, ctx) {
  const link = links.get(slug);
  if (!link) throw Object.assign(new Error('Enlace de donación no encontrado'), { status: 404 });
  const err = validateAmount(cop);
  if (err) throw Object.assign(new Error(err), { status: 400 });
  if (!PAYMENT_METHODS[method]) throw Object.assign(new Error('Medio de pago no válido'), { status: 400 });

  const q = await quote(cop);
  const id = newId();
  const d = donations.add({
    id,
    slug,
    linkTitle: link.title,
    cop,
    trm: q.trm,
    trmDate: q.trmDate,
    usdc: q.usdc,
    method,
    displayName: (displayName || '').trim().slice(0, 60) || null,
    status: 'processing',
    step: 'collect',
    projectHash: hashId(projectRef(slug)).toString('hex'),
    sourceHash: hashId(sourceRef(id)).toString('hex'),
    txs: {},
    createdAt: new Date().toISOString(),
  });
  chain = chain.then(() => process(d.id, ctx)).catch(() => {});
  return d;
}

async function process(id, { state }) {
  const platform = Keypair.fromSecret(state.platform.secret);
  const d = donations.get(id);
  try {
    // 1. Collection in pesos. SIMULATED: a real deployment would confirm a
    //    PSE/Nequi/card payment through a local payment provider here.
    await new Promise((r) => setTimeout(r, 1200));
    donations.update(id, { step: 'convert', collectedAt: new Date().toISOString() });

    // 2. The platform buys exactly the USDC owed on the Stellar DEX.
    const buy = await buyUsdc(platform, d.usdc);
    donations.update(id, {
      step: 'record',
      xlmSpent: buy.xlmQuoted,
      txs: { ...d.txs, convert: buy.hash },
    });

    // 3. Truway fund(): USDC moves into the foundation's treasury, earmarked
    //    for the link's project, and `project_funded` is emitted.
    const fund = await fundTreasury(
      platform,
      state.treasuryId,
      Buffer.from(d.projectHash, 'hex'),
      Buffer.from(d.sourceHash, 'hex'),
      toStroops(d.usdc),
    );
    donations.update(id, {
      status: 'done',
      step: 'done',
      ledger: fund.ledger,
      txs: { ...donations.get(id).txs, record: fund.hash },
      completedAt: new Date().toISOString(),
    });
    console.log(`Donación ${id}: ${d.cop} COP -> ${d.usdc} USDC ${txUrl(fund.hash)}`);
  } catch (e) {
    console.error(`Donación ${id} falló:`, e);
    donations.update(id, { status: 'failed', error: e.message });
  }
}

export function publicDonation(d) {
  if (!d) return null;
  return {
    id: d.id,
    slug: d.slug,
    linkTitle: d.linkTitle,
    cop: d.cop,
    trm: d.trm,
    trmDate: d.trmDate,
    usdc: d.usdc,
    method: PAYMENT_METHODS[d.method],
    displayName: d.displayName,
    status: d.status,
    step: d.step,
    error: d.status === 'failed' ? 'No pudimos completar la donación. No se hizo ningún cobro.' : null,
    projectHash: d.projectHash,
    sourceHash: d.sourceHash,
    sourceRef: sourceRef(d.id),
    txs: Object.fromEntries(Object.entries(d.txs).map(([k, h]) => [k, { hash: h, url: txUrl(h) }])),
    createdAt: d.createdAt,
    completedAt: d.completedAt || null,
  };
}
