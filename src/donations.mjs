// Donation flow: pesos (simulated collection) -> TRM -> USDC on the Stellar DEX
// -> Truway fund() into the foundation's treasury.
import { randomBytes } from 'node:crypto';
import { Keypair } from '@stellar/stellar-sdk';
import { MIN_COP, MAX_COP } from './config.mjs';
import { donations, links } from './db.mjs';
import { buyUsdc, fundTreasury, hashId, projectFundedEvents, toStroops, txUrl, usdcBalance } from './stellar.mjs';
import { copToUsdc, getTrm } from './trm.mjs';
import { anchorQuote, feesXlm, gatewayCosts, xlmPriceCop } from './costs.mjs';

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

/**
 * Pesos -> USDC. Uses the live quote of VANK, a Colombian anchor that takes
 * pesos by PSE (what the conversion would cost in production), and falls back
 * to the official TRM when the anchor does not answer.
 */
export async function quote(cop) {
  const [trm, anchor] = await Promise.all([getTrm(), anchorQuote(cop)]);
  const base = { cop, trm: trm.value, trmDate: trm.validFrom, trmSource: trm.source };
  if (anchor) {
    return {
      ...base,
      usdc: anchor.usdc,
      rate: anchor.price,
      rateSource: anchor.anchor,
      anchorFeeCop: anchor.feeCop,
      spreadPct: Number((((anchor.price - trm.value) / trm.value) * 100).toFixed(2)),
    };
  }
  return { ...base, usdc: copToUsdc(cop, trm.value), rate: trm.value, rateSource: 'TRM', anchorFeeCop: null, spreadPct: 0 };
}

/** Network fee this donation really paid, in XLM and in pesos. */
export async function settleFees(id) {
  const d = donations.get(id);
  if (!d || d.status !== 'done' || d.feeXlm != null) return d;
  const hashes = Object.values(d.txs);
  const [xlm, xlmCop] = await Promise.all([feesXlm(hashes), xlmPriceCop()]);
  if (!(xlm > 0)) return d;
  return donations.update(id, {
    feeXlm: Number(xlm.toFixed(7)),
    feeCop: xlmCop ? Math.max(1, Math.round(xlm * xlmCop)) : null,
    xlmCop,
  });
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
    rate: q.rate,
    rateSource: q.rateSource,
    spreadPct: q.spreadPct,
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

/**
 * Donations the server left half-way (it restarted, or fund() failed after
 * the USDC was bought) are picked up where they stopped. A donation that
 * already bought its USDC never buys again.
 */
export function resumePending(ctx) {
  const pending = donations.all().filter(
    (d) => d.status === 'processing' || (d.status === 'failed' && converted(d) && !d.txs.record),
  );
  for (const d of pending) {
    console.log(`Retomando la donación ${d.id} desde el paso ${d.step}`);
    donations.update(d.id, { status: 'processing', error: null });
    chain = chain.then(() => process(d.id, ctx)).catch(() => {});
  }
  return pending.length;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * USDC for the donation: bought on the DEX; if the DEX has no liquidity right
 * now, taken from USDC the gateway already holds (its float), and said so.
 */
async function convert(platform, usdc) {
  try {
    const buy = await buyUsdc(platform, usdc);
    return { hash: buy.hash, xlmSpent: buy.xlmQuoted, from: 'dex' };
  } catch (err) {
    const held = await usdcBalance(platform.publicKey()).catch(() => '0');
    if (Number(held) >= Number(usdc)) {
      console.warn(`DEX sin liquidez (${err.message}); uso ${usdc} USDC del inventario de la pasarela`);
      return { hash: null, xlmSpent: null, from: 'float' };
    }
    throw err;
  }
}

/** fund() with retries; before retrying, checks the network so a donation is never recorded twice. */
async function record(platform, state, d) {
  let last;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      return await fundTreasury(
        platform,
        state.treasuryId,
        Buffer.from(d.projectHash, 'hex'),
        Buffer.from(d.sourceHash, 'hex'),
        toStroops(d.usdc),
      );
    } catch (err) {
      last = err;
      console.warn(`fund() de ${d.id}, intento ${attempt}: ${err.message}`);
      await sleep(2000 * attempt);
      const events = await projectFundedEvents(state.treasuryId, state.deployLedger).catch(() => []);
      const ev = events.find((e) => e.source === d.sourceHash);
      if (ev) return { hash: ev.txHash, ledger: ev.ledger };
    }
  }
  throw last;
}

async function process(id, ctx) {
  const { state } = ctx;
  const platform = Keypair.fromSecret(state.platform.secret);
  const d = donations.get(id);
  try {
    // 1. Collection in pesos. SIMULATED: a real deployment would confirm a
    //    PSE/Nequi/card payment through a local payment provider here.
    if (!d.collectedAt) {
      await sleep(1200);
      donations.update(id, { step: 'convert', collectedAt: new Date().toISOString() });
    }

    // 2. The platform buys exactly the USDC owed on the Stellar DEX.
    if (!d.txs.convert && !d.convertedFrom) {
      const buy = await convert(platform, d.usdc);
      donations.update(id, {
        step: 'record',
        xlmSpent: buy.xlmSpent,
        convertedFrom: buy.from,
        txs: buy.hash ? { ...d.txs, convert: buy.hash } : d.txs,
      });
    }

    // 3. Truway fund(): USDC moves into the foundation's treasury, earmarked
    //    for the link's project, and `project_funded` is emitted.
    donations.update(id, { step: 'record' });
    const fund = await record(platform, state, d);
    donations.update(id, {
      status: 'done',
      step: 'done',
      ledger: fund.ledger,
      txs: { ...donations.get(id).txs, record: fund.hash },
      completedAt: new Date().toISOString(),
    });
    console.log(`Donación ${id}: ${d.cop} COP -> ${d.usdc} USDC ${txUrl(fund.hash)}`);
    await settleFees(id).catch((e) => console.warn(`Comisión de ${id}: ${e.message}`));
  } catch (e) {
    console.error(`Donación ${id} falló:`, e);
    donations.update(id, { status: 'failed', error: e.message });
    scheduleRetry(id, ctx);
  }
}

export const MAX_RETRIES = 3;
const converted = (d) => Boolean(d.txs.convert || d.convertedFrom);

// A donation whose USDC is already in hand is recorded again a minute later, a
// few times, without waiting for the server to restart.
function scheduleRetry(id, ctx) {
  const d = donations.get(id);
  if (!converted(d) || d.txs.record || (d.retries || 0) >= MAX_RETRIES) return;
  donations.update(id, { retries: (d.retries || 0) + 1 });
  setTimeout(() => {
    if (donations.get(id)?.status !== 'failed') return;
    console.log(`Reintentando el registro de la donación ${id}`);
    donations.update(id, { status: 'processing', error: null });
    chain = chain.then(() => process(id, ctx)).catch(() => {});
  }, 60_000).unref();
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
    rate: d.rate ?? d.trm,
    rateSource: d.rateSource ?? 'TRM',
    spreadPct: d.spreadPct ?? 0,
    feeXlm: d.feeXlm ?? null,
    feeCop: d.feeCop ?? null,
    gateway: gatewayCosts(d.cop),
    method: PAYMENT_METHODS[d.method],
    displayName: d.displayName,
    status: d.status,
    step: d.step,
    error: d.status === 'failed'
      ? converted(d)
        ? (d.retries || 0) < MAX_RETRIES
          ? 'Tu aporte ya se convirtió, pero falta registrarlo en la tesorería. Lo reintentamos solo en un minuto: vuelve a abrir tu comprobante en un rato.'
          : 'Tu aporte ya se convirtió, pero no pudimos registrarlo en la tesorería. Guarda tu código de comprobante: la fundación lo puede revisar.'
        : 'No pudimos completar la donación. No se hizo ningún cobro.'
      : null,
    convertedFrom: d.convertedFrom ?? 'dex',
    projectHash: d.projectHash,
    sourceHash: d.sourceHash,
    sourceRef: sourceRef(d.id),
    txs: Object.fromEntries(Object.entries(d.txs).map(([k, h]) => [k, { hash: h, url: txUrl(h) }])),
    createdAt: d.createdAt,
    completedAt: d.completedAt || null,
  };
}
