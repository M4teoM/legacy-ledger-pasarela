// Spending from the foundation's Truway treasury (Proof of Spend): a budget
// line and a payment, each proposed by one admin and approved by the other.
import { Address, Contract, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { fromStroops, hashId, sendSoroban, simulateView, soroban } from './stellar.mjs';

// Chart of accounts the foundation books payments to (Colombian PUC) and the
// default account of the supplier-payments line.
export const CHART = 'CO_PUC';
export const DEFAULT_ACCOUNT = '5195';

/** Opaque identifiers whose SHA-256 goes on-chain. */
export const lineRef = (slug) => `pasarela:linea:${slug}:pagos-a-proveedores`;
export const receiptRef = (invoice, part) => `pasarela:factura:${invoice}:parte:${part}`;
export const paymentRef = (payoutId, part) => `pasarela:pago:${payoutId}:parte:${part}`;
export const payeeRef = (taxId) => `pasarela:proveedor:${taxId}`;

const sym = (s) => xdr.ScVal.scvSymbol(s);
const bytes = (buf) => xdr.ScVal.scvBytes(Buffer.from(buf));
const i128 = (v) => nativeToScVal(BigInt(v), { type: 'i128' });
const addr = (a) => Address.fromString(a).toScVal();

/** A Soroban struct: a map whose symbol keys are sorted, as the host requires. */
export function struct(fields) {
  return xdr.ScVal.scvMap(
    Object.keys(fields)
      .sort()
      .map((k) => new xdr.ScMapEntry({ key: sym(k), val: fields[k] })),
  );
}

/** Contract enum variant with one value: `Variant(value)`. */
export const variant = (name, value) => xdr.ScVal.scvVec([sym(name), value]);

/** `Action::SetBudget(BudgetChange)` in the treasury asset. */
export function setBudgetAction({ project, line, source, account, currency, amountStroops }) {
  return variant(
    'SetBudget',
    struct({
      project: bytes(project),
      line: bytes(line),
      source: bytes(source),
      chart: sym(CHART),
      account: sym(account),
      currency: sym(currency),
      amount: i128(amountStroops),
    }),
  );
}

/** `Action::Pay(Payment)`: USDC leaves the treasury to `to`, backed by a receipt. */
export function payAction({ project, line, source, to, account, amountStroops, receiptHash, reference }) {
  return variant(
    'Pay',
    struct({
      project: bytes(project),
      line: bytes(line),
      source: bytes(source),
      to: addr(to),
      amount: i128(amountStroops),
      chart: sym(CHART),
      account: sym(account),
      receipt_hash: bytes(receiptHash),
      reference: bytes(reference),
    }),
  );
}

export async function propose(keypair, treasuryId, action) {
  const op = new Contract(treasuryId).call('propose', addr(keypair.publicKey()), action);
  const res = await sendSoroban(keypair, op);
  return { id: Number(scValToNative(res.returnValue)), hash: res.hash, ledger: res.ledger };
}

export async function approve(keypair, treasuryId, id) {
  const op = new Contract(treasuryId).call(
    'approve',
    addr(keypair.publicKey()),
    nativeToScVal(BigInt(id), { type: 'u64' }),
  );
  const res = await sendSoroban(keypair, op);
  return { hash: res.hash, ledger: res.ledger };
}

/** USDC (stroops) a source still holds in the treasury for a project. */
export async function fundsOf(treasuryId, projectHex, sourceHex) {
  const v = await simulateView(treasuryId, 'funds', [
    bytes(Buffer.from(projectHex, 'hex')),
    bytes(Buffer.from(sourceHex, 'hex')),
  ]);
  return BigInt(v);
}

/** Budget line, or null when it was never set. */
export async function lineOf(treasuryId, projectHex, lineHex, sourceHex) {
  const v = await simulateView(treasuryId, 'line', [
    bytes(Buffer.from(projectHex, 'hex')),
    bytes(Buffer.from(lineHex, 'hex')),
    bytes(Buffer.from(sourceHex, 'hex')),
  ]);
  return v ? { ...v, budget: BigInt(v.budget), paid: BigInt(v.paid) } : null;
}

export async function membersOf(treasuryId) {
  const m = await simulateView(treasuryId, 'members');
  const entries = m instanceof Map ? [...m.entries()] : Object.entries(m || {});
  return entries.map(([address, role]) => ({ address: String(address), role: Array.isArray(role) ? role[0] : String(role) }));
}

/** Every `payment_executed` event of the treasury, read from the network. */
export async function paymentEvents(treasuryId, startLedger) {
  const latest = await soroban.getLatestLedger();
  const start = Math.max(startLedger, latest.sequence - 120_000);
  const topic = sym('payment_executed').toXDR('base64');
  const out = [];
  let cursor;
  for (let page = 0; page < 20; page++) {
    const req = { filters: [{ type: 'contract', contractIds: [treasuryId], topics: [[topic, '*']] }], limit: 200 };
    if (cursor) req.cursor = cursor;
    else req.startLedger = start;
    const res = await soroban.getEvents(req);
    for (const e of res.events) {
      const v = scValToNative(e.value);
      const hex = (b) => Buffer.from(b).toString('hex');
      out.push({
        txHash: e.txHash,
        ledger: e.ledger,
        closedAt: e.ledgerClosedAt,
        project: hex(scValToNative(e.topic[1])),
        line: hex(v.line),
        source: hex(v.source),
        proposalId: Number(v.proposal_id),
        to: v.to,
        amount: fromStroops(v.amount),
        account: v.account,
        receiptHash: hex(v.receipt_hash),
        reference: hex(v.reference),
        proposer: v.proposer,
        approver: v.approver,
        sourceFunds: fromStroops(v.source_funds),
      });
    }
    if (res.events.length < 200) break;
    cursor = res.cursor;
  }
  return out;
}

export const hashHex = (text) => hashId(text).toString('hex');
