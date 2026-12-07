// End-to-end donation from the command line: `npm run donate -- 50000`
import { requireState } from '../src/config.mjs';
import { links, donations } from '../src/db.mjs';
import { startDonation, publicDonation } from '../src/donations.mjs';
import { createLink } from '../src/links.mjs';

const state = requireState();
const cop = Number(process.argv[2] || 50000);
const link =
  links.all()[0] ||
  createLink({
    title: 'Huerta escolar La Esperanza',
    description: 'Semillas, herramientas y riego para la huerta del colegio rural.',
    goalCop: 3000000,
  });

const d = await startDonation({ slug: link.slug, cop, method: 'pse', displayName: 'Prueba CLI' }, { state });
console.log(`Donación ${d.id}: ${cop} COP para "${link.title}" (${d.usdc} USDC a TRM ${d.trm})`);

let last = '';
for (;;) {
  const cur = donations.get(d.id);
  if (cur.step !== last) console.log(`  paso: ${cur.step}`);
  last = cur.step;
  if (cur.status !== 'processing') break;
  await new Promise((r) => setTimeout(r, 500));
}
console.log(JSON.stringify(publicDonation(donations.get(d.id)), null, 2));
