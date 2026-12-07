import { links } from './db.mjs';
import { hashId } from './stellar.mjs';
import { projectRef } from './donations.mjs';

export function slugify(text) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
}

export function createLink({ title, description = '', goalCop = null, amounts }) {
  title = String(title || '').trim().slice(0, 80);
  if (!title) throw Object.assign(new Error('El enlace necesita un nombre'), { status: 400 });
  const base = slugify(title) || 'donar';
  let slug = base;
  for (let i = 2; links.get(slug); i++) slug = `${base}-${i}`;
  const goal = Number(goalCop) > 0 ? Math.round(Number(goalCop)) : null;
  return links.add({
    slug,
    title,
    description: String(description).trim().slice(0, 280),
    goalCop: goal,
    amounts: Array.isArray(amounts) && amounts.length ? amounts : [20000, 50000, 100000],
    projectHash: hashId(projectRef(slug)).toString('hex'),
    createdAt: new Date().toISOString(),
  });
}
