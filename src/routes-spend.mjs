// HTTP routes for supplier payments and for showing donors how their
// donation was spent. Everything shown about spending is read from Stellar.
import { donations, links, payouts } from './db.mjs';
import { ensureOfframpAccount, payoutQuote } from './offramp.mjs';
import { timingSafeEqual } from 'node:crypto';
import {
  PAYOUT_STEPS,
  adminKeypairs,
  availableByDonation,
  closeInterrupted,
  payoutCost,
  publicPayout,
  settlePayoutFees,
  startPayout,
} from './payouts.mjs';
import { ensureFloat, preflight } from './preflight.mjs';
import { membersOf, paymentEvents } from './spend.mjs';
import { sourceRef } from './donations.mjs';
import { accountUrl, fromStroops, hashId, projectFundedEvents, txUrl } from './stellar.mjs';

const notFound = (msg) => Object.assign(new Error(msg), { status: 404 });

export function spendRoutes({ state, readJson, rateLimit }) {
  // Spending needs both admins' keys; a public demo started from published data
  // has them only if the host sets FOUNDATION_ADMIN_SECRETS.
  const canPay = () => adminKeypairs(state).length >= 2;
  // On a public server, PAYOUT_PIN keeps visitors from spending the demo treasury.
  const pin = process.env.PAYOUT_PIN || '';
  const pinOk = (given) => {
    if (!pin) return true;
    const a = Buffer.from(String(given ?? ''));
    const b = Buffer.from(pin);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  // A fresh server (the public demo) buys its USDC float, unless a donation is
  // being processed with the same account right now.
  if (!donations.all().some((d) => d.status === 'processing')) {
    ensureFloat(state).catch((e) => console.warn(`Sin inventario de USDC: ${e.message}`));
  }
  closeInterrupted();
  // The anchor's testnet account is ready before the first payout, not during it.
  if (canPay()) ensureOfframpAccount(state).catch((e) => console.warn(`Cuenta del anchor sin crear: ${e.message}`));

  // Payouts made before their cost was measured get it read from the network.
  (async () => {
    for (const p of payouts.all()) if (p.status === 'done' && p.networkFeeXlm == null) await settlePayoutFees(p.id).catch(() => {});
  })();

  let preflightCache = { at: 0, data: null };
  let cache = { at: 0, data: null };
  async function payments(force = false) {
    if (!force && cache.data && Date.now() - cache.at < 4000) return cache.data;
    cache = { at: Date.now(), data: await paymentEvents(state.treasuryId, state.deployLedger) };
    return cache.data;
  }

  return [
    ['GET', /^\/api\/payouts\/quote$/, async (_req, _m, url) => {
      const cop = Number(url.searchParams.get('cop'));
      const link = links.get(url.searchParams.get('slug') || '');
      if (!link) throw notFound('Campaña no encontrada');
      if (!Number.isInteger(cop) || cop <= 0) throw Object.assign(new Error('Monto inválido'), { status: 400 });
      const [quote, sources] = await Promise.all([payoutQuote(cop), availableByDonation(state, link.projectHash)]);
      const available = sources.reduce((a, s) => a + s.available, 0n);
      return { ...quote, availableUsdc: fromStroops(available), donations: sources.filter((s) => s.available > 0n).length };
    }],

    // Payments as the network records them, with what this server knows about
    // each one (supplier, invoice) joined by the hash of its receipt.
    ['GET', /^\/api\/payouts$/, async () => {
      const byReceipt = new Map();
      for (const p of payouts.all()) for (const part of p.parts) byReceipt.set(part.receiptHash, { p, part });
      const titles = Object.fromEntries(links.all().map((l) => [l.projectHash, l.title]));
      const events = await payments().catch(() => []);
      return {
        canPay: canPay(),
        needsPin: Boolean(pin),
        steps: PAYOUT_STEPS,
        payments: events.slice().reverse().map((e) => {
          const hit = byReceipt.get(e.receiptHash);
          const share = hit ? Number(hit.part.usdc) / Number(hit.p.usdc) : 0;
          const cost = hit ? payoutCost(hit.p) : null;
          return {
            amount: e.amount,
            cop: hit ? Math.round(hit.p.cop * share) : null,
            // This part's share of what paying the supplier cost (VANK + network).
            costCop: cost?.totalCop != null ? Math.round(cost.totalCop * share) : null,
            anchorFeeCop: cost?.anchorFeeCop != null ? Math.round(cost.anchorFeeCop * share) : null,
            networkFeeCop: cost?.networkFeeCop != null ? Math.round(cost.networkFeeCop * share) : null,
            supplier: hit?.p.supplier ?? null,
            concept: hit?.p.concept ?? null,
            invoice: hit?.p.invoice ?? null,
            account: e.account,
            projectTitle: titles[e.project] || 'Otro proyecto',
            proposalId: e.proposalId,
            closedAt: e.closedAt,
            txHash: e.txHash,
            txUrl: txUrl(e.txHash),
          };
        }),
      };
    }],

    ['POST', /^\/api\/payouts$/, async (req) => {
      if (!canPay()) {
        throw Object.assign(
          new Error('Este servidor no tiene las llaves de los admins de la fundación, así que no puede proponer ni aprobar pagos. Pruébalo en local con npm run setup.'),
          { status: 403 },
        );
      }
      rateLimit(req, 'payout');
      const body = await readJson(req);
      if (!pinOk(body.pin)) throw Object.assign(new Error('El PIN de la fundación no es correcto'), { status: 403 });
      return publicPayout(await startPayout(body, { state }));
    }],

    ['GET', /^\/api\/payouts\/(PG-[A-Z0-9-]+)$/, async (_req, m) => {
      let p = payouts.get(m[1]);
      if (!p) throw notFound('Pago no encontrado');
      if (p.status === 'done' && p.networkFeeXlm == null) p = (await settlePayoutFees(p.id).catch(() => p)) || p;
      // Anyone with the code can read it: the supplier's tax id and Bre-B key stay out.
      return publicPayout(p, { withPersonal: false });
    }],

    // Pre-demo check of every service a live donation and payment depend on.
    ['GET', /^\/api\/preflight$/, async () => {
      if (preflightCache.data && Date.now() - preflightCache.at < 30_000) return preflightCache.data;
      preflightCache = { at: Date.now(), data: await preflight(state, { canPay }) };
      return preflightCache.data;
    }],

    // Who governs the treasury, read from the contract: the gateway is not a member.
    ['GET', /^\/api\/treasury\/members$/, async () => {
      const members = await membersOf(state.treasuryId);
      return {
        members: members.map((m) => ({ ...m, url: accountUrl(m.address) })),
        gatewayIsMember: members.some((m) => m.address === state.platform.publicKey),
        gateway: state.platform.publicKey,
      };
    }],

    // How a donation was spent: `payment_executed` events whose source is this donation.
    ['GET', /^\/api\/donations\/(LL-[A-Z0-9-]+)\/usage$/, async (_req, m) => {
      const d = donations.get(m[1]);
      // A free host can restart with an empty disk, but the donation is still on
      // Stellar: its project_funded event, found by the hash of its code, gives the amount.
      const sourceHash = d?.sourceHash ?? hashId(sourceRef(m[1])).toString('hex');
      let donatedUsdc = d?.usdc;
      if (!d) {
        const ev = (await projectFundedEvents(state.treasuryId, state.deployLedger)).find((e) => e.source === sourceHash);
        if (!ev) throw notFound('Comprobante no encontrado');
        donatedUsdc = Number(ev.amount).toFixed(2);
      }
      const mine = (await payments(true)).filter((e) => e.source === sourceHash);
      const byReceipt = new Map();
      for (const p of payouts.all()) for (const part of p.parts) byReceipt.set(part.receiptHash, { p, part });
      const used = mine.reduce((a, e) => a + Number(e.amount), 0);
      return {
        donatedUsdc,
        usedUsdc: used.toFixed(2),
        payments: mine.map((e) => {
          const hit = byReceipt.get(e.receiptHash);
          return {
            amount: e.amount,
            cop: hit ? Math.round((hit.p.cop * Number(hit.part.usdc)) / Number(hit.p.usdc)) : null,
            supplier: hit?.p.supplier ?? null,
            concept: hit?.p.concept ?? null,
            invoice: hit?.p.invoice ?? null,
            receiptHash: e.receiptHash,
            proposalId: e.proposalId,
            closedAt: e.closedAt,
            ledger: e.ledger,
            txUrl: txUrl(e.txHash),
          };
        }),
      };
    }],
  ];
}
