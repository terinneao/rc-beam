/* RC beam capacity — frontend.
   Units: cm, kg, ksc (kg/cm²), kg·m. */

'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const form = $('#form');

let CATALOG = { standards: [], bars: [], grades: [] };

const fmt = (v, n = 2) =>
  v == null || !Number.isFinite(Number(v))
    ? '—'
    : Number(v).toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n });

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const barsFor = (std) => CATALOG.bars.filter((b) => b.standard_code === std);
const gradesFor = (std) => CATALOG.grades.filter((g) => g.standard_code === std);
const findBar = (std, designation) => CATALOG.bars.find((b) => b.standard_code === std && b.designation === designation);

/* ---------------------------------------------------------------- *
 * catalog load + dependent selects
 * ---------------------------------------------------------------- */

async function loadCatalog() {
  const res = await fetch('/api/catalog');
  if (!res.ok) throw new Error('Could not load the rebar database.');
  CATALOG = await res.json();

  for (const sel of $$('select[data-role="standard"]')) {
    sel.innerHTML = CATALOG.standards
      .map((s) => `<option value="${esc(s.code)}">${esc(s.code)} — ${s.bar_type} bars</option>`)
      .join('');
  }
  // Sensible defaults: deformed bars for main steel, round bars for stirrups.
  form.mainStandard.value = 'TIS24';
  form.stirStandard.value = 'TIS20';

  refreshGrades('mainStandard', 'mainGrade', 'fy', 'SD40');
  refreshGrades('stirStandard', 'stirGrade', 'fyt', 'SR24');
  refreshBars('mainStandard', 'mainBar', 'DB20');
  refreshBars('mainStandard', 'compBar', 'DB16');
  refreshBars('stirStandard', 'stirBar', 'RB9');

  renderDatabase();
  recalcDerived();
}

function refreshGrades(stdField, gradeField, strengthField, preferred) {
  const std = form[stdField].value;
  const list = gradesFor(std);
  const sel = form[gradeField];
  const keep = sel.value;
  sel.innerHTML = list.map((g) => `<option value="${esc(g.name)}">${esc(g.name)} — fy ${g.fy_ksc} ksc</option>`).join('');
  sel.value = list.some((g) => g.name === keep) ? keep : (list.some((g) => g.name === preferred) ? preferred : list[0]?.name);
  syncStrength(gradeField, stdField, strengthField);
}

function syncStrength(gradeField, stdField, strengthField) {
  const g = gradesFor(form[stdField].value).find((x) => x.name === form[gradeField].value);
  if (g) form[strengthField].value = g.fy_ksc;
}

function refreshBars(stdField, barField, preferred) {
  const std = form[stdField].value;
  const sel = form[barField];
  const keep = sel.value;
  const allowNone = sel.dataset.allowNone === '1';
  const list = barsFor(std);
  sel.innerHTML =
    (allowNone ? '<option value="">— none —</option>' : '') +
    list
      .map((b) => `<option value="${esc(b.designation)}">${esc(b.designation)} — ⌀${b.nominal_dia_mm} mm, ${b.area_cm2} cm²</option>`)
      .join('');
  sel.value = list.some((b) => b.designation === keep) ? keep : (list.some((b) => b.designation === preferred) ? preferred : list[0]?.designation);
}

/* ---------------------------------------------------------------- *
 * derived areas
 * ---------------------------------------------------------------- */

function recalcDerived() {
  const mainStd = form.mainStandard.value;
  const stirStd = form.stirStandard.value;

  const main = findBar(mainStd, form.mainBar.value);
  const comp = findBar(mainStd, form.compBar.value);
  const stir = findBar(stirStd, form.stirBar.value);

  const n = Math.max(0, parseInt(form.nMain.value, 10) || 0);
  const nc = Math.max(0, parseInt(form.nComp.value, 10) || 0);
  const legs = Math.max(0, parseInt(form.legs.value, 10) || 0);

  form.As.value = main ? (main.area_cm2 * n).toFixed(3) : '0';
  form.Asc.value = comp ? (comp.area_cm2 * nc).toFixed(3) : '0';
  form.Av.value = stir ? (stir.area_cm2 * legs).toFixed(3) : '0';
  form.At.value = stir ? stir.area_cm2.toFixed(3) : '0';

  document.body.classList.toggle('is-tsection', form.sectionType.value === 'T');
  drawSection();
}

/* ---------------------------------------------------------------- *
 * payload + submit
 * ---------------------------------------------------------------- */

function collect() {
  const mainStd = form.mainStandard.value;
  const stirStd = form.stirStandard.value;
  const main = findBar(mainStd, form.mainBar.value);
  const comp = findBar(mainStd, form.compBar.value);
  const stir = findBar(stirStd, form.stirBar.value);

  const v = (name) => form[name].value;
  return {
    sectionType: form.sectionType.value,
    bw: v('bw'), h: v('h'), bf: v('bf'), hf: v('hf'), cover: v('cover'),
    fc: v('fc'), fy: v('fy'), fyt: v('fyt'), fyc: v('fy'), Es: v('Es'), lambda: v('lambda'),
    As: v('As'), Asc: v('Asc'), Av: v('Av'), At: v('At'), Al: v('Al'), s: v('s'),
    d: v('d'), dt: v('dt'), dc: v('dc'),
    nLayers: v('nLayers'), clearLayer: v('clearLayer'),
    dbMain: main ? main.nominal_dia_mm / 10 : 2.0,
    dbComp: comp ? comp.nominal_dia_mm / 10 : 1.6,
    dbStirrup: stir ? stir.nominal_dia_mm / 10 : 0.9,
    Mu: v('Mu'), Vu: v('Vu'), Tu: v('Tu'), Nu: v('Nu'),
    deductConcrete: form.deductConcrete.checked,
  };
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const errBox = $('#errors');
  errBox.hidden = true;

  let data;
  try {
    const res = await fetch('/api/calc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(collect()),
    });
    data = await res.json();
  } catch (err) {
    errBox.hidden = false;
    errBox.innerHTML = `<strong>Request failed</strong><ul><li>${esc(err.message)}</li></ul>`;
    return;
  }

  if (!data.ok) {
    errBox.hidden = false;
    errBox.innerHTML = `<strong>Cannot compute this section</strong><ul>${(data.errors || ['Unknown error']).map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`;
    return;
  }
  render(data);
});

form.addEventListener('input', (e) => {
  const t = e.target;
  if (t.name === 'mainStandard') {
    refreshGrades('mainStandard', 'mainGrade', 'fy', 'SD40');
    refreshBars('mainStandard', 'mainBar', 'DB20');
    refreshBars('mainStandard', 'compBar', 'DB16');
  }
  if (t.name === 'stirStandard') {
    refreshGrades('stirStandard', 'stirGrade', 'fyt', 'SR24');
    refreshBars('stirStandard', 'stirBar', 'RB9');
  }
  if (t.name === 'mainGrade') syncStrength('mainGrade', 'mainStandard', 'fy');
  if (t.name === 'stirGrade') syncStrength('stirGrade', 'stirStandard', 'fyt');
  recalcDerived();
});

$('#reset').addEventListener('click', () => {
  form.reset();
  loadCatalog();
  $('#errors').hidden = true;
  for (const id of ['out-flex', 'out-shear', 'out-torsion', 'out-checks']) $('#' + id).innerHTML = '';
  $('#s-mn').textContent = $('#s-vn').textContent = $('#s-tn').textContent = '—';
  $('#verdict').hidden = true;
});

/* ---------------------------------------------------------------- *
 * rendering
 * ---------------------------------------------------------------- */

const kv = (items) =>
  `<div class="kv">${items
    .map(([lbl, val]) => `<div><span class="lbl">${lbl}</span><span class="val">${val}</span></div>`)
    .join('')}</div>`;

function render(d) {
  const f = d.flexure, s = d.shear, t = d.torsion;

  $('#s-mn').textContent = fmt(f.phiMn, 0);
  $('#s-vn').textContent = fmt(s.phiVn, 0);
  $('#s-tn').textContent = t.ok ? fmt(t.phiTn, 0) : '—';

  const verdict = $('#verdict');
  verdict.hidden = false;
  if (d.summary.allPass) {
    verdict.className = 'verdict pass';
    verdict.innerHTML = '✓ All ACI 318-19 checks satisfied.';
  } else {
    verdict.className = 'verdict fail';
    verdict.innerHTML =
      `✕ ${d.summary.failed.length} check(s) not satisfied:<ul>${d.summary.failed.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  }

  /* ---- flexure ---- */
  $('#out-flex').innerHTML =
    `<div class="headline">
       <span class="lbl">φM<sub>n</sub> =</span><span class="big">${fmt(f.phiMn, 0)}</span><span class="lbl">kg·m</span>
       <span class="lbl">(M<sub>n</sub> = ${fmt(f.Mn, 0)} kg·m, φ = ${f.phi})</span>
       <span class="tag ${f.classification === 'Tension-controlled' ? 'ok' : f.classification === 'Transition' ? 'warn' : 'bad'}">${f.classification}</span>
     </div>` +
    kv([
      ['β₁', fmt(f.beta1, 3)],
      ['c — neutral axis', `${fmt(f.c)} cm`],
      ['a — stress block', `${fmt(f.a)} cm`],
      ['εt', fmt(f.epsT, 5)],
      ['εty', fmt(f.epsTy, 5)],
      ['ρ = As/(bw·d)', fmt(f.rho, 5)],
      ['As,min', `${fmt(f.AsMin, 2)} cm²`],
      ['fs (tension)', `${fmt(f.fsTension, 0)} ksc`],
      ['f′s (compr.)', `${fmt(f.fsCompression, 0)} ksc`],
      ['Cc', `${fmt(f.Cc, 0)} kg`],
      ['Cs', `${fmt(f.Cs, 0)} kg`],
      ['T', `${fmt(f.T, 0)} kg`],
    ]) +
    `<p class="note">Tension steel ${f.tensionYielded ? 'yields' : '<strong>does not yield</strong>'} at nominal strength.
      φ from ACI 318-19 Table 21.2.2; strain compatibility with ε<sub>cu</sub> = 0.003 and the equivalent
      rectangular stress block of §22.2.2.4.</p>`;

  /* ---- shear ---- */
  $('#out-shear').innerHTML =
    `<div class="headline">
       <span class="lbl">φV<sub>n</sub> =</span><span class="big">${fmt(s.phiVn, 0)}</span><span class="lbl">kg</span>
       <span class="lbl">(V<sub>n</sub> = V<sub>c</sub> + V<sub>s</sub> = ${fmt(s.Vn, 0)} kg, φ = ${s.phi})</span>
     </div>` +
    kv([
      ['Vc — concrete', `${fmt(s.Vc, 0)} kg`],
      ['Vs — stirrups', `${fmt(s.Vs, 0)} kg`],
      ['Vs limit', `${fmt(s.VsMax, 0)} kg`],
      ['ρw', fmt(s.rhoW, 5)],
      ['Av/s provided', `${fmt(s.AvPerS, 4)} cm²/cm`],
      ['Av/s minimum', `${fmt(s.AvMinPerS, 4)} cm²/cm`],
      ['s max (shear)', `${fmt(s.sMax, 1)} cm`],
    ]) +
    `<p class="note">${esc(s.vcBasis)}${s.vcCapped ? ' — governed by the upper bound V<sub>c</sub> ≤ 1.34·λ·√f′c·b<sub>w</sub>·d.' : ''}</p>`;

  /* ---- torsion ---- */
  if (!t.ok) {
    $('#out-torsion').innerHTML = `<p class="note">${esc(t.error)}</p>`;
  } else {
    $('#out-torsion').innerHTML =
      `<div class="headline">
         <span class="lbl">φT<sub>n</sub> =</span><span class="big">${fmt(t.phiTn, 0)}</span><span class="lbl">kg·m</span>
         <span class="lbl">(T<sub>n</sub> = ${fmt(t.Tn, 0)} kg·m, φ = ${t.phi})</span>
         <span class="tag info">governed by ${esc(t.governedBy)}</span>
       </div>` +
      kv([
        ['Acp', `${fmt(t.Acp, 0)} cm²`],
        ['pcp', `${fmt(t.pcp, 1)} cm`],
        ['Aoh', `${fmt(t.Aoh, 0)} cm²`],
        ['ph', `${fmt(t.ph, 1)} cm`],
        ['Ao = 0.85·Aoh', `${fmt(t.Ao, 0)} cm²`],
        ['θ', `${t.theta}°`],
        ['φT,th', `${fmt(t.phiTth, 0)} kg·m`],
        ['φT,cr', `${fmt(t.phiTcr, 0)} kg·m`],
        ['Tn — stirrups', `${fmt(t.TnTransverse, 0)} kg·m`],
        ['Tn — long. steel', `${fmt(t.TnLongitudinal, 0)} kg·m`],
        ['Al required', `${fmt(t.AlReq, 2)} cm²`],
        ['Al minimum', `${fmt(t.AlMin, 2)} cm²`],
        ['s max (torsion)', `${fmt(t.sMaxTorsion, 1)} cm`],
      ]) +
      (t.interaction
        ? `<p class="note">Section adequacy §22.7.7.1: √[(V<sub>u</sub>/b<sub>w</sub>d)² + (T<sub>u</sub>p<sub>h</sub>/1.7A<sub>oh</sub>²)²] =
             <strong>${fmt(t.interaction.lhs)}</strong> ksc vs. limit <strong>${fmt(t.interaction.rhs)}</strong> ksc
             (ratio ${fmt(t.interaction.ratio, 2)}) —
             <span class="tag ${t.interaction.pass ? 'ok' : 'bad'}">${t.interaction.pass ? 'OK' : 'ENLARGE SECTION'}</span></p>`
        : '') +
      (t.designNote ? `<p class="note">${esc(t.designNote)}</p>` : '') +
      `<p class="note">Torsion is taken on the web rectangle b<sub>w</sub>×h; for a T-section this is conservative
        because overhanging flange contributions to A<sub>cp</sub> are ignored.</p>`;
  }

  /* ---- checks ---- */
  const all = [...f.checks, ...s.checks, ...(t.ok ? t.checks : [])];
  $('#out-checks').innerHTML =
    `<div class="table-wrap"><table>
       <thead><tr><th>Check</th><th class="num">Required</th><th class="num">Provided</th><th>Unit</th><th>Status</th></tr></thead>
       <tbody>${all
         .map(
           (c) => `<tr>
             <td>${esc(c.label)}</td>
             <td class="num">${c.inverted ? '≤ ' : '≥ '}${fmt(c.demand, c.unit === '-' ? 5 : 2)}</td>
             <td class="num">${fmt(c.provided, c.unit === '-' ? 5 : 2)}</td>
             <td>${esc(c.unit)}</td>
             <td><span class="tag ${c.pass ? 'ok' : 'bad'}">${c.pass ? 'PASS' : 'FAIL'}</span></td>
           </tr>`
         )
         .join('')}</tbody>
     </table></div>`;

  drawSection(d.inputs);
}

/* ---------------------------------------------------------------- *
 * section drawing
 * ---------------------------------------------------------------- */

function drawSection(inputs) {
  const svg = $('#section-svg');
  const n = (name) => parseFloat(form[name].value) || 0;

  const isT = form.sectionType.value === 'T';
  const bw = n('bw'), h = n('h');
  const bf = isT ? Math.max(n('bf'), bw) : bw;
  const hf = isT ? n('hf') : 0;
  const cover = n('cover');
  const dbs = (findBar(form.stirStandard.value, form.stirBar.value)?.nominal_dia_mm || 9) / 10;
  const dbm = (findBar(form.mainStandard.value, form.mainBar.value)?.nominal_dia_mm || 20) / 10;
  const dbc = (findBar(form.mainStandard.value, form.compBar.value)?.nominal_dia_mm || 16) / 10;
  const nMain = Math.max(0, parseInt(form.nMain.value, 10) || 0);
  const nComp = Math.max(0, parseInt(form.nComp.value, 10) || 0);
  const nLayers = Math.max(1, parseInt(form.nLayers.value, 10) || 1);

  if (bw <= 0 || h <= 0) { svg.innerHTML = ''; return; }

  const PAD = 30, W = 320, H = 300;
  const sc = Math.min((W - 2 * PAD) / bf, (H - 2 * PAD) / h);
  const px = (v) => v * sc;
  const x0 = (W - px(bf)) / 2;
  const y0 = (H - px(h)) / 2;
  const wx0 = x0 + px((bf - bw) / 2);

  const parts = [];
  // concrete outline
  if (isT && bf > bw) {
    const d = [
      `M ${x0} ${y0}`, `H ${x0 + px(bf)}`, `V ${y0 + px(hf)}`,
      `H ${wx0 + px(bw)}`, `V ${y0 + px(h)}`, `H ${wx0}`,
      `V ${y0 + px(hf)}`, `H ${x0}`, 'Z',
    ].join(' ');
    parts.push(`<path d="${d}" fill="var(--concrete)" stroke="var(--concrete-line)" stroke-width="1.5"/>`);
  } else {
    parts.push(`<rect x="${wx0}" y="${y0}" width="${px(bw)}" height="${px(h)}" fill="var(--concrete)" stroke="var(--concrete-line)" stroke-width="1.5"/>`);
  }

  // closed stirrup (centreline of the outermost tie)
  const sx = wx0 + px(cover + dbs / 2);
  const sy = y0 + px(cover + dbs / 2);
  const sw = px(bw - 2 * cover - dbs);
  const sh = px(h - 2 * cover - dbs);
  if (sw > 0 && sh > 0) {
    parts.push(`<rect x="${sx}" y="${sy}" width="${sw}" height="${sh}" rx="${px(1)}"
      fill="none" stroke="var(--steel)" stroke-width="1.6" opacity="0.85"/>`);
  }

  // bar circles
  const bar = (cx, cy, dia) =>
    `<circle cx="${cx}" cy="${cy}" r="${Math.max(2.2, px(dia / 2))}" fill="var(--steel)"/>`;

  const spread = (count, dia, cy) => {
    if (count <= 0) return '';
    const inset = px(cover + dbs + dia / 2);
    const left = wx0 + inset;
    const right = wx0 + px(bw) - inset;
    if (count === 1) return bar((left + right) / 2, cy, dia);
    const step = (right - left) / (count - 1);
    return Array.from({ length: count }, (_, i) => bar(left + i * step, cy, dia)).join('');
  };

  // tension bars, distributed over the requested number of layers
  const clearLayer = n('clearLayer') || 2.5;
  const perLayer = Math.ceil(nMain / nLayers);
  let placed = 0;
  for (let L = 0; L < nLayers && placed < nMain; L++) {
    const count = Math.min(perLayer, nMain - placed);
    const cy = y0 + px(h - cover - dbs - dbm / 2 - L * (dbm + clearLayer));
    parts.push(spread(count, dbm, cy));
    placed += count;
  }
  // compression bars
  parts.push(spread(nComp, dbc, y0 + px(cover + dbs + dbc / 2)));

  // dimension labels
  const label = (x, y, txt, anchor = 'middle') =>
    `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="10" font-family="ui-monospace, monospace" fill="var(--muted)">${txt}</text>`;
  parts.push(label(W / 2, y0 + px(h) + 16, `${isT ? `bf=${bf}  ` : ''}bw=${bw} cm`));
  parts.push(`<text x="${wx0 - 8}" y="${y0 + px(h) / 2}" text-anchor="middle" font-size="10"
      font-family="ui-monospace, monospace" fill="var(--muted)"
      transform="rotate(-90 ${wx0 - 8} ${y0 + px(h) / 2})">h=${h} cm</text>`);

  if (inputs) {
    const dy = y0 + px(inputs.d);
    parts.push(`<line x1="${wx0 + px(bw) + 4}" y1="${y0}" x2="${wx0 + px(bw) + 4}" y2="${dy}"
        stroke="var(--muted)" stroke-width="1" stroke-dasharray="3 2"/>`);
    parts.push(label(wx0 + px(bw) + 20, (y0 + dy) / 2, `d=${Number(inputs.d).toFixed(1)}`, 'start'));
  }

  svg.innerHTML = parts.join('');
}

/* ---------------------------------------------------------------- *
 * rebar database viewer
 * ---------------------------------------------------------------- */

function renderDatabase(active) {
  const codes = CATALOG.standards.map((s) => s.code);
  const cur = active && codes.includes(active) ? active : codes[0];
  const std = CATALOG.standards.find((s) => s.code === cur);

  const tabs = `<div class="dbtabs">${codes
    .map((c) => `<button type="button" data-std="${esc(c)}" class="${c === cur ? 'active' : ''}">${esc(c)}</button>`)
    .join('')}</div>`;

  const gradeRows = gradesFor(cur)
    .map((g) => `<tr><td><strong>${esc(g.name)}</strong></td><td class="num">${g.fy_ksc}</td><td class="num">${g.fu_ksc}</td><td>${esc(g.notes || '')}</td></tr>`)
    .join('');

  const barRows = barsFor(cur)
    .map((b) => `<tr><td><strong>${esc(b.designation)}</strong></td><td class="num">${b.nominal_dia_mm}</td>
        <td class="num">${b.area_cm2}</td><td class="num">${b.perimeter_cm}</td><td class="num">${b.mass_kg_per_m}</td></tr>`)
    .join('');

  $('#out-db').innerHTML =
    tabs +
    `<p class="note" style="margin-top:0">${esc(std.title)}<br>${esc(std.description)}</p>
     <div class="table-wrap"><table>
       <thead><tr><th>Grade</th><th class="num">fy (ksc)</th><th class="num">fu (ksc)</th><th>Notes</th></tr></thead>
       <tbody>${gradeRows}</tbody></table></div>
     <div class="table-wrap" style="margin-top:12px"><table>
       <thead><tr><th>Bar</th><th class="num">⌀ (mm)</th><th class="num">Area (cm²)</th><th class="num">Perim. (cm)</th><th class="num">Mass (kg/m)</th></tr></thead>
       <tbody>${barRows}</tbody></table></div>`;

  for (const b of $$('#out-db .dbtabs button')) {
    b.addEventListener('click', () => renderDatabase(b.dataset.std));
  }
}

/* ---------------------------------------------------------------- */

loadCatalog().catch((err) => {
  const errBox = $('#errors');
  errBox.hidden = false;
  errBox.innerHTML = `<strong>Startup error</strong><ul><li>${esc(err.message)}</li></ul>`;
});
