// End-to-end supplier payment from the command line: `npm run payout -- 30000`
// Pays from the first campaign's donations through the Truway treasury.
import { requireState } from '../src/config.mjs';
import { links, payouts } from '../src/db.mjs';
import { publicPayout, startPayout } from '../src/payouts.mjs';
import { setViewSource } from '../src/stellar.mjs';

const state = requireState();
setViewSource(state.platform.publicKey);
const cop = Number(process.argv[2] || 30000);
const link = links.all()[0];
if (!link) {
  console.error('No hay campañas. Corre primero: npm run donate');
  process.exit(1);
}

const p = await startPayout(
  {
    slug: link.slug,
    supplier: 'Distribuidora El Cerro SAS',
    taxId: '900123456-7',
    brebKey: '@distelcerro',
    invoice: `FE-${Date.now().toString().slice(-6)}`,
    concept: 'Mercados para familias',
    cop,
  },
  { state },
);
console.log(`Pago ${p.id}: $${cop} a ${p.supplier} = ${p.usdc} USDC (${p.rateSource}) en ${p.parts.length} parte(s)`);

let last = '';
for (;;) {
  const cur = payouts.get(p.id);
  if (cur.step !== last) console.log(`  paso: ${cur.step}`);
  last = cur.step;
  if (cur.status !== 'processing') break;
  await new Promise((r) => setTimeout(r, 500));
}
console.log(JSON.stringify(publicPayout(payouts.get(p.id)), null, 2));
