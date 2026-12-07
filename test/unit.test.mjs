import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fromStroops, hashId, toStroops } from '../src/stellar.mjs';
import { copToUsdc } from '../src/trm.mjs';
import { projectRef, sourceRef, validateAmount } from '../src/donations.mjs';
import { slugify } from '../src/links.mjs';

test('amounts use 7 decimals like Stellar tokens', () => {
  assert.equal(toStroops('14.19'), 141_900_000n);
  assert.equal(toStroops('1'), 10_000_000n);
  assert.equal(toStroops('0.0000001'), 1n);
  assert.equal(toStroops('1.123456789'), 11_234_567n, 'extra decimals are truncated');
  assert.equal(fromStroops(141_900_000n), '14.1900000');
  assert.equal(fromStroops(toStroops('2400.5')), '2400.5000000');
});

test('pesos convert to USDC rounding down to the cent', () => {
  assert.equal(copToUsdc(50_000, 3523.12), '14.19');
  assert.equal(copToUsdc(3523.12, 3523.12), '1.00');
  assert.equal(copToUsdc(5_000, 4000), '1.25');
  assert.equal(copToUsdc(1, 3500), '0.00');
});

test('on-chain identifiers are SHA-256 of opaque references, never personal data', () => {
  const h = hashId(sourceRef('LL-AAAA-BBBB-CCCC'));
  assert.equal(h.length, 32);
  assert.equal(
    h.toString('hex'),
    createHash('sha256').update('pasarela:donacion:LL-AAAA-BBBB-CCCC').digest('hex'),
  );
  assert.equal(projectRef('huerta'), 'pasarela:proyecto:huerta');
});

test('amount limits are enforced', () => {
  assert.equal(validateAmount(50_000), null);
  assert.match(validateAmount(100), /mínimo/);
  assert.match(validateAmount(99_000_000), /máximo/);
  assert.match(validateAmount(1500.5), /entero/);
});

test('campaign names become readable slugs', () => {
  assert.equal(slugify('Huerta escolar La Esperanza'), 'huerta-escolar-la-esperanza');
  assert.equal(slugify('  Niños & Niñas: ¡útiles 2027!  '), 'ninos-ninas-utiles-2027');
});

test('payment gateway costs include IVA', async () => {
  const { gatewayCosts } = await import('../src/costs.mjs');
  const [nequi, card, pse] = gatewayCosts(100_000);
  assert.equal(nequi.cop, 1785);
  assert.equal(card.cop, 2368);
  assert.equal(pse.cop, 3201);
});

test('a fixed PSE fee gets cheaper than a percentage as donations grow', async () => {
  const { costTable, ANCHOR } = await import('../src/costs.mjs');
  const [small, large] = costTable([50_000, 500_000], { spreadPct: 0.29, networkFeeCop: 40 });
  assert.equal(small.ours, ANCHOR.depositFeeCop + 145 + 40);
  assert.ok(large.oursPct < small.oursPct);
  assert.ok(large.ours < Math.min(...large.gateway.map((g) => g.cop)));
});

test('a failed donation tells the donor what really happens next', async () => {
  const { publicDonation, MAX_RETRIES } = await import('../src/donations.mjs');
  const base = { id: 'LL-AAAA-BBBB-CCCC', cop: 50_000, method: 'pse', status: 'failed', txs: {} };
  assert.match(publicDonation(base).error, /No se hizo ningún cobro/);
  assert.match(publicDonation({ ...base, txs: { convert: 'abc' }, retries: 1 }).error, /reintentamos solo en un minuto/);
  assert.match(publicDonation({ ...base, convertedFrom: 'float', retries: 1 }).error, /reintentamos solo en un minuto/);
  assert.match(publicDonation({ ...base, txs: { convert: 'abc' }, retries: MAX_RETRIES }).error, /Guarda tu código/);
});
