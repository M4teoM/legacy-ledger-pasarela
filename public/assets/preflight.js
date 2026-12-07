// Foundation panel: "ready for the demo" check of every service, in the header.
import { api, esc } from '/assets/common.js';

const host = document.getElementById('preflight');

async function run() {
  host.innerHTML = '<summary class="btn btn-ghost btn-sm">Revisando la demo…</summary>';
  try {
    const r = await api('/api/preflight');
    const bad = r.checks.filter((c) => c.level === 'fail').length;
    const label = r.ok
      ? `✓ Listo para la demo${r.warnings ? ` · ${r.warnings} ${r.warnings === 1 ? 'aviso' : 'avisos'}` : ''}`
      : `⚠ ${bad} ${bad === 1 ? 'punto' : 'puntos'} por revisar`;
    host.innerHTML = `<summary class="btn btn-ghost btn-sm" style="${r.ok ? '' : 'color:var(--bad)'}">${label}</summary>
      <div class="card" style="position:absolute;right:0;z-index:5;width:min(420px,90vw);margin-top:8px;text-align:left">
        <ul style="list-style:none;padding:0;margin:0">${r.checks.map((c) => `<li style="padding:6px 0;border-top:1px solid var(--line)">${c.level === 'ok' ? '✓' : c.level === 'warn' ? '•' : '⚠'} <strong>${esc(c.label)}</strong><br><small>${esc(c.detail || '')} · ${c.ms} ms</small></li>`).join('')}</ul>
        <button type="button" class="btn-ghost btn-sm" style="margin-top:8px" id="preflight-again">Revisar otra vez</button>
      </div>`;
    host.querySelector('#preflight-again').addEventListener('click', run);
  } catch (e) {
    host.innerHTML = `<summary class="btn btn-ghost btn-sm" style="color:var(--bad)">⚠ No se pudo revisar: ${esc(e.message)}</summary>`;
  }
}

run();
