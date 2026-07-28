/*
 * Hand-check of the ACI 318-19 engine.  Run:  node src/verify.js
 *
 * Reference section (all closed-form, singly reinforced so the values can be
 * reproduced with a calculator):
 *   bw = 30 cm, h = 60 cm, d = 54 cm, f'c = 240 ksc, fy = 4000 ksc, fyt = 2400 ksc
 *   As  = 4-DB20 = 12.566 cm²      A's = 0
 *   stirrups RB9, 2 legs, s = 15 cm, cover 4 cm,  Al = 4.0 cm²
 */

'use strict';

const { analyze } = require('./aci318');

const SQ = Math.sqrt(240); // 15.49193

// ---- hand values -----------------------------------------------------
const As = 12.566, fy = 4000, fc = 240, bw = 30, d = 54, fyt = 2400;
const a = (As * fy) / (0.85 * fc * bw);
const c = a / 0.85;
const epsT = (0.003 * (d - c)) / c;
const Mn = (As * fy * (d - a / 2)) / 100; // kg·m

const Vc = 0.17 * Math.sqrt(10.19716) * SQ * bw * d;
const Av = 2 * 0.6362;
const Vs = (Av * fyt * d) / 15;

const Aoh = (30 - 8 - 0.9) * (60 - 8 - 0.9);
const ph = 2 * (30 - 8 - 0.9 + (60 - 8 - 0.9));
const Ao = 0.85 * Aoh;
const TnT = (2 * Ao * 0.6362 * fyt) / 15 / 100;      // stirrup-governed, kg·m
const TnL = (2 * Ao * 4.0 * fy) / ph / 100;          // longitudinal-governed, kg·m

const expected = {
  'flexure.a': a,
  'flexure.c': c,
  'flexure.epsT': epsT,
  'flexure.phi': 0.9,
  'flexure.Mn': Mn,
  'flexure.phiMn': 0.9 * Mn,
  'shear.Vc': Vc,
  'shear.Vs': Vs,
  'shear.Vn': Vc + Vs,
  'shear.phiVn': 0.75 * (Vc + Vs),
  'torsion.Aoh': Aoh,
  'torsion.ph': ph,
  'torsion.Ao': Ao,
  'torsion.TnTransverse': TnT,
  'torsion.TnLongitudinal': TnL,
  'torsion.Tn': Math.min(TnT, TnL),
  'torsion.phiTn': 0.75 * Math.min(TnT, TnL),
};

// ---- engine ----------------------------------------------------------
const res = analyze({
  sectionType: 'rect',
  bw: 30, h: 60, cover: 4,
  fc: 240, fy: 4000, fyt: 2400, Es: 2.04e6, lambda: 1,
  As: 12.566, Asc: 0,
  d: 54, dt: 54, dc: 5.9,
  Av: 1.2724, At: 0.6362, Al: 4.0, s: 15,
  dbStirrup: 0.9, dbMain: 2.0,
  Mu: 18000, Vu: 12000, Tu: 1500,
});

if (!res.ok) {
  console.error('analyze() failed:', res.errors);
  process.exit(1);
}

const get = (path) => path.split('.').reduce((o, k) => o?.[k], res);

let failures = 0;
console.log('key                        expected        engine       diff');
console.log('-'.repeat(64));
for (const [key, exp] of Object.entries(expected)) {
  const got = Number(get(key));
  // Engine values are rounded for display, so compare on relative tolerance.
  const tol = Math.max(Math.abs(exp) * 1e-3, 5e-4);
  const ok = Math.abs(got - exp) <= tol;
  if (!ok) failures++;
  console.log(
    `${key.padEnd(26)} ${exp.toFixed(5).padStart(13)} ${got.toFixed(5).padStart(13)} ` +
    `${(got - exp).toExponential(1).padStart(9)}  ${ok ? 'ok' : 'MISMATCH'}`
  );
}

console.log('-'.repeat(64));
console.log('classification :', res.flexure.classification);
console.log('Vc basis       :', res.shear.vcBasis);
console.log('torsion note   :', res.torsion.designNote);
console.log('governed by    :', res.torsion.governedBy);
console.log('all checks pass:', res.summary.allPass, res.summary.failed);

// Independent sanity checks on behaviour, not just arithmetic.
const overReinforced = analyze({
  bw: 30, h: 60, cover: 4, fc: 240, fy: 4000, fyt: 2400,
  As: 90, Asc: 0, d: 54, Av: 1.2724, At: 0.6362, Al: 4, s: 15,
});
const compressionControlled =
  overReinforced.ok && overReinforced.flexure.classification === 'Compression-controlled';
console.log('over-reinforced -> compression-controlled:', compressionControlled,
  `(phi=${overReinforced.flexure?.phi}, epsT=${overReinforced.flexure?.epsT})`);
if (!compressionControlled) failures++;

// Doubly reinforced must beat singly reinforced for the same tension steel.
const singly = analyze({ bw: 30, h: 60, cover: 4, fc: 240, fy: 4000, fyt: 2400, As: 30, Asc: 0, d: 54, Av: 1.2724, At: 0.6362, Al: 4, s: 15 });
const doubly = analyze({ bw: 30, h: 60, cover: 4, fc: 240, fy: 4000, fyt: 2400, As: 30, Asc: 10, d: 54, dc: 5.9, Av: 1.2724, At: 0.6362, Al: 4, s: 15 });
const doublyHelps = doubly.flexure.phiMn > singly.flexure.phiMn;
console.log('doubly reinforced > singly reinforced   :', doublyHelps,
  `(${singly.flexure.phiMn} -> ${doubly.flexure.phiMn} kg·m)`);
if (!doublyHelps) failures++;

console.log(failures === 0 ? '\nAll verification checks passed.' : `\n${failures} MISMATCH(es).`);
process.exit(failures === 0 ? 0 : 1);
