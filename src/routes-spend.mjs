// HTTP routes for supplier payments and for showing donors how their
// donation was spent. Everything shown about spending is read from Stellar.
import { donations, links, payouts } from './db.mjs';
import { payoutQuote } from './offramp.mjs';
import { PAYOUT_STEPS, availableByDonation, publicPayout, startPayout } from './payouts.mjs';
import { membersOf, paymentEvents } from './spend.mjs';
import { accountUrl, fromStroops, txUrl } from './stellar.mjs';

const notFound = (msg) => Object.assign(new Error(msg), { status: 404 });

export function spendRoutes({ state, readJson }) {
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

    ['GET', /^\/api\/payouts$/, async () => ({
      steps: PAYOUT_STEPS,
      payouts: payouts.all().slice().reverse().map((p) => publicPayout(p)),
    })],

    ['POST', /^\/api\/payouts$/, async (req) => publicPayout(await startPayout(await readJson(req), { state }))],

    ['GET', /^\/api\/payouts\/(PG-[A-Z0-9-]+)$/, async (_req, m) => {
      const p = payouts.get(m[1]);
      if (!p) throw notFound('Pago no encontrado');
      return publicPayout(p);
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
      if (!d) throw notFound('Comprobante no encontrado');
      const mine = (await payments(true)).filter((e) => e.source === d.sourceHash);
      const byReceipt = new Map();
      for (const p of payouts.all()) for (const part of p.parts) byReceipt.set(part.receiptHash, { p, part });
      const used = mine.reduce((a, e) => a + Number(e.amount), 0);
      return {
        donatedUsdc: d.usdc,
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
