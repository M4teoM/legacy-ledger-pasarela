import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Keypair, scValToNative } from '@stellar/stellar-sdk';
import { payAction, setBudgetAction, struct, receiptRef, paymentRef } from '../src/spend.mjs';
import { adminKeypairs, allocate, normalizeInvoice, payoutCost, validatePayout } from '../src/payouts.mjs';
import { usdcCeil } from '../src/offramp.mjs';
import { hashId } from '../src/stellar.mjs';

const h = (s) => hashId(s);

test('an invoice written in different ways gives the same receipt hash', () => {
  assert.equal(normalizeInvoice(' fe 2201 '), 'FE2201');
  assert.equal(normalizeInvoice('FE-2201'), 'FE-2201');
  assert.deepEqual(h(receiptRef(normalizeInvoice('fe-2201'), 1)),h(receiptRef(normalizeInvoice('FE-2201 '), 1)));
});

test('contract structs are maps with sorted keys, as Soroban requires', () => {
  const v = struct({ to: h('a'), amount: h('b'), source: h('c') });
  const keys = v.map().map((e) => e.key().sym().toString());
  assert.deepEqual(keys, ['amount', 'source', 'to']);
});

test('Action::Pay carries the payment the treasury expects', () => {
  const to = Keypair.random().publicKey();
  const native = scValToNative(
    payAction({
      project: h('p'), line: h('l'), source: h('s'), to, account: '5195',
      amountStroops: 92_800_000n, receiptHash: h('r'), reference: h('x'),
    }),
  );
  assert.equal(native[0], 'Pay');
  assert.equal(native[1].to, to);
  assert.equal(native[1].amount, 92_800_000n);
  assert.equal(native[1].chart, 'CO_PUC');
  assert.equal(native[1].account, '5195');
  assert.deepEqual(Buffer.from(native[1].receipt_hash), h('r'));
});

test('Action::SetBudget is in the treasury currency', () => {
  const native = scValToNative(
    setBudgetAction({ project: h('p'), line: h('l'), source: h('s'), account: '5195', currency: 'USDC', amountStroops: 10n }),
  );
  assert.equal(native[0], 'SetBudget');
  assert.equal(native[1].currency, 'USDC');
  assert.equal(native[1].amount, 10n);
});

test('a payment is split across donations, oldest first, never beyond what each holds', () => {
  const sources = [
    { source: 'a', available: 50n },
    { source: 'b', available: 0n },
    { source: 'c', available: 80n },
  ];
  assert.deepEqual(allocate(sources, 30n), [{ source: 'a', amountStroops: 30n }]);
  assert.deepEqual(allocate(sources, 100n), [
    { source: 'a', amountStroops: 50n },
    { source: 'c', amountStroops: 50n },
  ]);
  assert.equal(allocate(sources, 131n), null);
});

test('each part of a payment has its own receipt, since a receipt backs only one payment', () => {
  assert.notEqual(receiptRef('FE-1', 1), receiptRef('FE-1', 2));
  assert.notEqual(paymentRef('PG-1', 1), paymentRef('PG-1', 2));
});

test('USDC owed to the anchor rounds up, so the supplier gets at least the pesos owed', () => {
  assert.equal(usdcCeil(9.271), '9.28');
  assert.equal(usdcCeil(9.28), '9.28');
  assert.equal(usdcCeil(0.001), '0.01');
});

test('payments need a supplier, tax id, Bre-B key, invoice and a PUC account', () => {
  const ok = { supplier: 'X SAS', taxId: '900123456-7', brebKey: '@xsas', invoice: 'FE-1', account: '5195', cop: 50_000 };
  assert.equal(validatePayout(ok), null);
  assert.match(validatePayout({ ...ok, taxId: 'abc' }), /NIT/);
  assert.match(validatePayout({ ...ok, account: 'gastos' }), /PUC/);
  assert.match(validatePayout({ ...ok, cop: 500 }), /entre/);
});

test("the cost of a payout adds VANK's fee and the measured network fee", () => {
  const c = payoutCost({ cop: 50_000, feeCop: 1837, networkFeeCop: 251, networkFeeXlm: 0.42, networkTxs: 4 });
  assert.equal(c.totalCop, 2088);
  assert.equal(c.totalPct, 4.18);
  assert.equal(payoutCost({ cop: 50_000 }).totalCop, null, 'unknown until measured');
});

test('admin keys come from local state or the environment, and only the treasury admins count', () => {
  const [a, b, stranger] = [Keypair.random(), Keypair.random(), Keypair.random()];
  const published = { foundation: { admins: [{ publicKey: a.publicKey() }, { publicKey: b.publicKey() }] } };
  assert.equal(adminKeypairs(published, {}).length, 0);
  const env = { FOUNDATION_ADMIN_SECRETS: `${b.secret()}, ${stranger.secret()},no-es-llave,${a.secret()}` };
  assert.deepEqual(adminKeypairs(published, env).map((k) => k.publicKey()), [a.publicKey(), b.publicKey()]);
  const local = { foundation: { admins: [{ publicKey: a.publicKey(), secret: a.secret() }, { publicKey: b.publicKey(), secret: b.secret() }] } };
  assert.equal(adminKeypairs(local, {}).length, 2);
});
