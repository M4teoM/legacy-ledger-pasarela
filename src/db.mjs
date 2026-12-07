// Tiny JSON store for payment links and donation receipts. Off-chain only:
// the chain gets hashes, never names or contact data.
import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { DATA_DIR, DB_FILE } from './config.mjs';

let db = null;

function load() {
  if (db) return db;
  db = existsSync(DB_FILE)
    ? JSON.parse(readFileSync(DB_FILE, 'utf8'))
    : { links: [], donations: [] };
  db.payouts ??= [];
  return db;
}

function persist() {
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(db, null, 2) + '\n');
  renameSync(tmp, DB_FILE);
}

export const links = {
  all: () => load().links,
  get: (slug) => load().links.find((l) => l.slug === slug),
  add(link) {
    load().links.push(link);
    persist();
    return link;
  },
};

export const donations = {
  all: () => load().donations,
  get: (id) => load().donations.find((d) => d.id === id),
  add(d) {
    load().donations.push(d);
    persist();
    return d;
  },
  update(id, patch) {
    const d = donations.get(id);
    Object.assign(d, patch);
    persist();
    return d;
  },
};

// Payments the foundation made from its treasury to suppliers, paid out in pesos.
export const payouts = {
  all: () => load().payouts,
  get: (id) => load().payouts.find((p) => p.id === id),
  add(p) {
    load().payouts.push(p);
    persist();
    return p;
  },
  update(id, patch) {
    const p = payouts.get(id);
    Object.assign(p, patch);
    persist();
    return p;
  },
};
