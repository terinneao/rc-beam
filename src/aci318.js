/*
 * ACI 318-19 reinforced-concrete beam section capacity.
 *
 * INTERNAL UNIT SYSTEM (metric-gravitational, "kg-m" family)
 *   length   cm
 *   force    kg
 *   stress   ksc = kg/cm^2
 *   moment   kg*cm internally, reported as kg*m
 *
 * ACI 318-19 code coefficients are written in SI (MPa, N, mm). Every one of
 * them is converted here through the two factors below so the origin of each
 * number stays traceable:
 *   - a coefficient multiplying sqrt(f'c) scales by sqrt(10.1972) = 3.19331
 *   - a coefficient multiplying a plain stress scales by 10.1972
 */

'use strict';

const MPA_TO_KSC = 10.19716;           // 1 MPa = 10.19716 kg/cm^2
const SQRT_COEF = Math.sqrt(MPA_TO_KSC); // converts c*sqrt(f'c[MPa]) -> c'*sqrt(f'c[ksc])

const k = (cMPa) => cMPa * SQRT_COEF;   // for sqrt(f'c) coefficients
const p = (cMPa) => cMPa * MPA_TO_KSC;  // for plain-stress coefficients

const C = {
  // --- shear, ACI 318-19 Table 22.5.5.1 & 22.5.1.2 --------------------
  VC_A: k(0.17),       // 0.543  : Vc = 0.17*lam*sqrt(f'c)*bw*d
  VC_RHO: k(0.66),     // 2.108  : Vc = 0.66*lam_s*lam*rho^(1/3)*sqrt(f'c)*bw*d
  VC_CAP: k(0.42),     // 1.341  : upper bound on Vc
  VS_CAP: k(0.66),     // 2.108  : Vn <= Vc + 0.66*sqrt(f'c)*bw*d
  VS_SPACING: k(0.33), // 1.054  : threshold for halving max stirrup spacing
  // --- minimum shear reinforcement, ACI 318-19 Table 9.6.3.4 ----------
  AV_MIN_A: k(0.062),  // 0.198
  AV_MIN_B: p(0.35),   // 3.569
  // --- torsion, ACI 318-19 Table 22.7.5.1 / 22.7.4.1 / 9.6.4.3 --------
  T_TH: k(0.083),      // 0.265  : threshold torsion
  T_CR: k(0.33),       // 1.054  : cracking torsion
  AL_MIN: k(0.42),     // 1.341  : minimum longitudinal torsion steel
  AT_S_MIN: p(0.175),  // 1.785  : floor on At/s used in Al,min
  // --- minimum flexural steel, ACI 318-19 Table 9.6.1.2 ---------------
  AS_MIN_A: k(0.25),   // 0.798
  AS_MIN_B: p(1.4),    // 14.28
};

const PHI_SHEAR = 0.75;   // ACI 318-19 Table 21.2.1 (shear and torsion)
const PHI_MIN_FLEX = 0.65;
const PHI_MAX_FLEX = 0.90;
const ECU = 0.003;        // ACI 318-19 22.2.2.1
const ES_DEFAULT = 2.04e6; // ksc (= 200 000 MPa), ACI 318-19 20.2.2.2

const KGCM_TO_KGM = 1 / 100;

/* ==================================================================== *
 *  helpers
 * ==================================================================== */

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const r = (x, n = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** n) / 10 ** n : null);

/** ACI 318-19 Table 22.2.2.4.3 -- equivalent stress block depth factor. */
function beta1(fcKsc) {
  const fcMPa = fcKsc / MPA_TO_KSC;
  if (fcMPa <= 28) return 0.85;
  if (fcMPa >= 55) return 0.65;
  return 0.85 - (0.05 * (fcMPa - 28)) / 7;
}

/** ACI 318-19 Table 21.2.2 -- strength reduction factor for moment. */
function phiFlexure(epsT, fy, Es) {
  const epsTy = fy / Es;
  if (epsT <= epsTy) return { phi: PHI_MIN_FLEX, classification: 'Compression-controlled' };
  if (epsT >= epsTy + 0.003) return { phi: PHI_MAX_FLEX, classification: 'Tension-controlled' };
  const phi = PHI_MIN_FLEX + 0.25 * ((epsT - epsTy) / 0.003);
  return { phi, classification: 'Transition' };
}

/* ==================================================================== *
 *  FLEXURE  -- ACI 318-19 Ch. 22.2
 * ==================================================================== */

/**
 * Compression zone geometry for a rectangular or flanged (T) section.
 * Returns { area, yBar } where yBar is the centroid depth below the top fibre.
 */
function compressionZone(a, geom) {
  const { bw, bf, hf, sectionType } = geom;
  if (sectionType !== 'T' || a <= hf) {
    const b = sectionType === 'T' ? bf : bw;
    return { area: b * a, yBar: a / 2, flangeOnly: true };
  }
  const aFlange = bf * hf;
  const aWeb = bw * (a - hf);
  const area = aFlange + aWeb;
  const yBar = (aFlange * (hf / 2) + aWeb * (hf + (a - hf) / 2)) / area;
  return { area, yBar, flangeOnly: false };
}

function flexure(inp) {
  const { fc, fy, fyc, Es, As, Asc, d, dc, dt, geom, deductConcrete } = inp;
  const b1 = beta1(fc);

  // Steel stress at a trial neutral-axis depth c (positive = tension).
  const fsTension = (c) => clamp(Es * ECU * ((d - c) / c), -fy, fy);
  const fsComp = (c) => clamp(Es * ECU * ((c - dc) / c), -fyc, fyc);

  // Net force: Cc + Cs - T = 0
  const netForce = (c) => {
    const a = Math.min(b1 * c, geom.h);
    const cz = compressionZone(a, geom);
    const Cc = 0.85 * fc * cz.area;
    let fsc = fsComp(c);
    // Compression steel displaces concrete that is already counted in Cc.
    if (deductConcrete && fsc > 0 && a >= dc) fsc = Math.max(0, fsc - 0.85 * fc);
    const Cs = Asc * fsc;
    const T = As * fsTension(c);
    return { net: Cc + Cs - T, a, cz, Cc, Cs, T, fsc, fst: fsTension(c) };
  };

  // Bisection on c. Lower bound: tiny. Upper bound: deep enough that the
  // section is heavily over-reinforced and net force is certainly positive.
  let lo = 1e-6;
  let hi = Math.max(geom.h * 3, 10);
  if (netForce(hi).net < 0) {
    return { ok: false, error: 'No equilibrium found - reinforcement area is unrealistically large for this section.' };
  }
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (netForce(mid).net < 0) lo = mid;
    else hi = mid;
  }
  const c = (lo + hi) / 2;
  const st = netForce(c);

  // Moments taken about the centroid of the tension reinforcement.
  const Mn = st.Cc * (d - st.cz.yBar) + st.Cs * (d - dc); // kg*cm
  const epsT = (ECU * (dt - c)) / c;
  const { phi, classification } = phiFlexure(epsT, fy, Es);

  // Minimum flexural reinforcement, ACI 318-19 9.6.1.2
  const AsMin = Math.max((C.AS_MIN_A * Math.sqrt(fc)) / fy, C.AS_MIN_B / fy) * geom.bw * d;

  const checks = [];
  checks.push({
    label: 'Minimum flexural steel, As,min (9.6.1.2)',
    demand: r(AsMin, 3),
    provided: r(As, 3),
    unit: 'cm²',
    pass: As >= AsMin - 1e-9,
  });
  checks.push({
    label: 'Net tensile strain εt ≥ 0.004 for beams (9.3.3.1)',
    demand: 0.004,
    provided: r(epsT, 5),
    unit: '-',
    pass: epsT >= 0.004,
  });
  if (inp.Mu != null) {
    checks.push({
      label: 'Flexural strength, φMn ≥ Mu',
      demand: r(inp.Mu, 1),
      provided: r(phi * Mn * KGCM_TO_KGM, 1),
      unit: 'kg·m',
      pass: phi * Mn * KGCM_TO_KGM >= inp.Mu,
    });
  }

  return {
    ok: true,
    beta1: r(b1, 4),
    c: r(c, 3),
    a: r(st.a, 3),
    epsT: r(epsT, 5),
    epsTy: r(fy / Es, 5),
    classification,
    phi: r(phi, 3),
    Cc: r(st.Cc, 0),
    Cs: r(st.Cs, 0),
    T: r(st.T, 0),
    fsTension: r(st.fst, 0),
    fsCompression: r(st.fsc, 0),
    tensionYielded: Math.abs(st.fst - fy) < 1e-6,
    compressionYielded: Math.abs(st.fsc - fyc) < 1e-6 || Math.abs(st.fsc - (fyc - 0.85 * fc)) < 1e-6,
    Mn: r(Mn * KGCM_TO_KGM, 1),
    phiMn: r(phi * Mn * KGCM_TO_KGM, 1),
    AsMin: r(AsMin, 3),
    rho: r(As / (geom.bw * d), 5),
    checks,
  };
}

/* ==================================================================== *
 *  SHEAR  -- ACI 318-19 Ch. 22.5
 * ==================================================================== */

function shear(inp) {
  const { fc, fyt, lambda, bw, d, As, Av, s, Nu, Ag } = inp;
  const sqfc = Math.sqrt(fc);
  const rhoW = As / (bw * d);

  // Minimum shear reinforcement, ACI 318-19 Table 9.6.3.4
  const AvMinPerS = Math.max((C.AV_MIN_A * sqfc * bw) / fyt, (C.AV_MIN_B * bw) / fyt); // cm²/cm
  const AvPerS = s > 0 ? Av / s : 0;
  const hasMinShearReinf = AvPerS >= AvMinPerS - 1e-12;

  // Axial term Nu/(6Ag), capped at 0.05 f'c per ACI 318-19 Table 22.5.5.1 note
  const axial = Ag > 0 ? clamp(Nu / (6 * Ag), -0.05 * fc, 0.05 * fc) : 0;

  let vc, vcBasis;
  if (hasMinShearReinf) {
    // Table 22.5.5.1 (a) -- the simple expression
    vc = C.VC_A * lambda * sqfc + axial;
    vcBasis = "Table 22.5.5.1(a): Vc = 0.17·λ·√f'c·bw·d  (Av ≥ Av,min)";
  } else {
    // Table 22.5.5.1 (c) -- size effect applies
    const dMm = d * 10;
    const lamS = Math.min(1.0, Math.sqrt(2 / (1 + dMm / 250)));
    vc = C.VC_RHO * lamS * lambda * Math.cbrt(rhoW) * sqfc + axial;
    vcBasis = `Table 22.5.5.1(c): Vc = 0.66·λs·λ·ρw^(1/3)·√f'c·bw·d  (Av < Av,min, λs = ${r(lamS, 3)})`;
  }
  const vcCap = C.VC_CAP * lambda * sqfc;
  const vcCapped = vc > vcCap;
  vc = Math.min(vc, vcCap);
  const Vc = Math.max(0, vc * bw * d);

  const VsRaw = s > 0 ? (Av * fyt * d) / s : 0;
  const VsMax = C.VS_CAP * sqfc * bw * d; // ACI 318-19 22.5.1.2
  const Vs = Math.min(VsRaw, VsMax);
  const Vn = Vc + Vs;
  const phiVn = PHI_SHEAR * Vn;

  // Maximum stirrup spacing, ACI 318-19 Table 9.7.6.2.2
  const sMaxIsHalved = VsRaw > C.VS_SPACING * sqfc * bw * d;
  const sMax = sMaxIsHalved ? Math.min(d / 4, 30) : Math.min(d / 2, 60); // cm

  const checks = [];
  checks.push({
    label: 'Minimum stirrups, Av/s (Table 9.6.3.4)',
    demand: r(AvMinPerS, 4),
    provided: r(AvPerS, 4),
    unit: 'cm²/cm',
    pass: hasMinShearReinf,
  });
  checks.push({
    label: 'Maximum stirrup spacing (Table 9.7.6.2.2)',
    demand: r(sMax, 1),
    provided: r(s, 1),
    unit: 'cm',
    pass: s <= sMax + 1e-9,
    inverted: true,
  });
  checks.push({
    label: "Vs ≤ 0.66·√f'c·bw·d (22.5.1.2)",
    demand: r(VsMax, 0),
    provided: r(VsRaw, 0),
    unit: 'kg',
    pass: VsRaw <= VsMax + 1e-6,
    inverted: true,
  });
  if (inp.Vu != null) {
    checks.push({
      label: 'Shear strength, φVn ≥ Vu',
      demand: r(inp.Vu, 0),
      provided: r(phiVn, 0),
      unit: 'kg',
      pass: phiVn >= inp.Vu,
    });
  }

  return {
    ok: true,
    rhoW: r(rhoW, 5),
    vcBasis,
    vcCapped,
    Vc: r(Vc, 0),
    VsRaw: r(VsRaw, 0),
    VsMax: r(VsMax, 0),
    Vs: r(Vs, 0),
    Vn: r(Vn, 0),
    phiVn: r(phiVn, 0),
    phi: PHI_SHEAR,
    AvMinPerS: r(AvMinPerS, 4),
    AvPerS: r(AvPerS, 4),
    sMax: r(sMax, 1),
    checks,
  };
}

/* ==================================================================== *
 *  TORSION  -- ACI 318-19 Ch. 22.7
 * ==================================================================== */

function torsion(inp) {
  const { fc, fy, fyt, lambda, bw, h, cover, dbStirrup, At, s, Al, d, Av } = inp;
  const sqfc = Math.sqrt(fc);
  const theta = 45; // ACI 318-19 22.7.6.1.2 for non-prestressed members
  const cot = 1 / Math.tan((theta * Math.PI) / 180);

  // Torsion is taken on the web rectangle only (conservative for T-sections).
  const Acp = bw * h;
  const pcp = 2 * (bw + h);

  const x1 = bw - 2 * cover - dbStirrup; // c/c of outermost closed stirrup
  const y1 = h - 2 * cover - dbStirrup;
  if (x1 <= 0 || y1 <= 0) {
    return { ok: false, error: 'Cover and stirrup diameter consume the whole section - check geometry.' };
  }
  const Aoh = x1 * y1;
  const ph = 2 * (x1 + y1);
  const Ao = 0.85 * Aoh; // ACI 318-19 22.7.6.1.1

  const Tth = (C.T_TH * lambda * sqfc * Acp * Acp) / pcp; // kg*cm
  const Tcr = (C.T_CR * lambda * sqfc * Acp * Acp) / pcp;

  // Nominal torsional moment: the lesser of what the closed stirrups and the
  // longitudinal steel can develop (ACI 318-19 22.7.6.1).
  const TnTransverse = s > 0 ? (2 * Ao * At * fyt * cot) / s : 0;
  const TnLongitudinal = ph > 0 ? (2 * Ao * Al * fy) / (ph * cot) : 0;
  const Tn = Math.min(TnTransverse, TnLongitudinal);
  const governedBy = TnTransverse <= TnLongitudinal ? 'closed stirrups (At/s)' : 'longitudinal steel (Al)';
  const phiTn = PHI_SHEAR * Tn;

  // Required longitudinal steel for the provided At/s, ACI 318-19 22.7.6.1
  const AtPerS = s > 0 ? At / s : 0;
  const AlReq = AtPerS * ph * (fyt / fy) * cot * cot;

  // Minimum longitudinal torsion steel, ACI 318-19 9.6.4.3
  const AtPerSForMin = Math.max(AtPerS, C.AT_S_MIN * bw / fyt);
  const AlMin = Math.max(0, (C.AL_MIN * sqfc * Acp) / fy - AtPerSForMin * ph * (fyt / fy));

  // Minimum combined transverse steel, ACI 318-19 9.6.4.2
  const combinedPerS = s > 0 ? (Av + 2 * At) / s : 0;
  const combinedMinPerS = Math.max((C.AV_MIN_A * sqfc * bw) / fyt, (C.AV_MIN_B * bw) / fyt);

  // Maximum spacing for torsional stirrups, ACI 318-19 9.7.6.3.3
  const sMaxTorsion = Math.min(ph / 8, 30);

  const checks = [];
  checks.push({
    label: 'Min. combined transverse steel, (Av+2At)/s (9.6.4.2)',
    demand: r(combinedMinPerS, 4),
    provided: r(combinedPerS, 4),
    unit: 'cm²/cm',
    pass: combinedPerS >= combinedMinPerS - 1e-12,
  });
  checks.push({
    label: 'Longitudinal torsion steel, Al ≥ max(Al,req, Al,min)',
    demand: r(Math.max(AlReq, AlMin), 3),
    provided: r(Al, 3),
    unit: 'cm²',
    pass: Al >= Math.max(AlReq, AlMin) - 1e-9,
  });
  checks.push({
    label: 'Max. torsional stirrup spacing, min(ph/8, 30 cm) (9.7.6.3.3)',
    demand: r(sMaxTorsion, 1),
    provided: r(s, 1),
    unit: 'cm',
    pass: s <= sMaxTorsion + 1e-9,
    inverted: true,
  });

  // Section-adequacy interaction, ACI 318-19 22.7.7.1 (solid section)
  let interaction = null;
  if (inp.Vu != null && inp.Tu != null && inp.Vc != null) {
    const TuKgCm = inp.Tu * 100;
    const lhs = Math.sqrt(
      (inp.Vu / (bw * d)) ** 2 + ((TuKgCm * ph) / (1.7 * Aoh * Aoh)) ** 2
    );
    const rhs = PHI_SHEAR * (inp.Vc / (bw * d) + C.VS_CAP * sqfc);
    interaction = {
      lhs: r(lhs, 2),
      rhs: r(rhs, 2),
      ratio: r(lhs / rhs, 3),
      pass: lhs <= rhs + 1e-9,
    };
    checks.push({
      label: 'Section adequacy under V+T (22.7.7.1)',
      demand: r(rhs, 2),
      provided: r(lhs, 2),
      unit: 'ksc',
      pass: interaction.pass,
      inverted: true,
    });
  }

  let designNote;
  const TuKgCm = inp.Tu != null ? inp.Tu * 100 : null;
  if (TuKgCm != null && TuKgCm < PHI_SHEAR * Tth) {
    designNote = 'Tu < φTth — torsion may be neglected (ACI 318-19 22.7.1.1).';
  } else if (TuKgCm != null && TuKgCm < PHI_SHEAR * Tcr) {
    designNote = 'φTth ≤ Tu < φTcr — torsion must be designed for; section is uncracked in torsion.';
  } else if (TuKgCm != null) {
    designNote = 'Tu ≥ φTcr — section is torsionally cracked; full torsion design governs.';
  }

  if (inp.Tu != null) {
    checks.push({
      label: 'Torsional strength, φTn ≥ Tu',
      demand: r(inp.Tu, 1),
      provided: r(phiTn * KGCM_TO_KGM, 1),
      unit: 'kg·m',
      pass: phiTn * KGCM_TO_KGM >= inp.Tu,
    });
  }

  return {
    ok: true,
    Acp: r(Acp, 1),
    pcp: r(pcp, 1),
    x1: r(x1, 2),
    y1: r(y1, 2),
    Aoh: r(Aoh, 1),
    ph: r(ph, 2),
    Ao: r(Ao, 1),
    theta,
    Tth: r(Tth * KGCM_TO_KGM, 1),
    Tcr: r(Tcr * KGCM_TO_KGM, 1),
    phiTth: r(PHI_SHEAR * Tth * KGCM_TO_KGM, 1),
    phiTcr: r(PHI_SHEAR * Tcr * KGCM_TO_KGM, 1),
    TnTransverse: r(TnTransverse * KGCM_TO_KGM, 1),
    TnLongitudinal: r(TnLongitudinal * KGCM_TO_KGM, 1),
    Tn: r(Tn * KGCM_TO_KGM, 1),
    phiTn: r(phiTn * KGCM_TO_KGM, 1),
    governedBy,
    phi: PHI_SHEAR,
    AlReq: r(AlReq, 3),
    AlMin: r(AlMin, 3),
    AtPerS: r(AtPerS, 4),
    sMaxTorsion: r(sMaxTorsion, 1),
    interaction,
    designNote,
    checks,
  };
}

/* ==================================================================== *
 *  top-level driver
 * ==================================================================== */

function num(v, fallback = 0) {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : fallback;
}

/**
 * @param {object} raw  section definition, all lengths cm, forces kg,
 *                      stresses ksc, moments kg*m
 */
function analyze(raw) {
  const errors = [];

  const sectionType = raw.sectionType === 'T' ? 'T' : 'rect';
  const bw = num(raw.bw);
  const h = num(raw.h);
  const bf = sectionType === 'T' ? num(raw.bf, bw) : bw;
  const hf = sectionType === 'T' ? num(raw.hf) : 0;
  const cover = num(raw.cover, 4);

  const fc = num(raw.fc);
  const fy = num(raw.fy);
  const fyc = num(raw.fyc, fy);
  const fyt = num(raw.fyt, fy);
  const Es = num(raw.Es, ES_DEFAULT);
  const lambda = num(raw.lambda, 1);

  const As = num(raw.As);
  const Asc = num(raw.Asc);
  const dbStirrup = num(raw.dbStirrup, 0.9); // cm
  const dbMain = num(raw.dbMain, 2.0);
  const dbComp = num(raw.dbComp, dbMain);

  // Effective depths: derived from cover unless explicitly overridden.
  const nLayers = Math.max(1, Math.round(num(raw.nLayers, 1)));
  const clearLayer = num(raw.clearLayer, 2.5);
  const autoD = h - cover - dbStirrup - dbMain / 2 - ((nLayers - 1) * (dbMain + clearLayer)) / 2;
  const autoDt = h - cover - dbStirrup - dbMain / 2;
  const d = raw.d != null && raw.d !== '' ? num(raw.d) : autoD;
  const dt = raw.dt != null && raw.dt !== '' ? num(raw.dt) : Math.max(autoDt, d);
  const dc = raw.dc != null && raw.dc !== '' ? num(raw.dc) : cover + dbStirrup + dbComp / 2;

  const Av = num(raw.Av);
  const At = num(raw.At);
  const Al = num(raw.Al);
  const s = num(raw.s);

  const Mu = raw.Mu === '' || raw.Mu == null ? null : num(raw.Mu);
  const Vu = raw.Vu === '' || raw.Vu == null ? null : num(raw.Vu);
  const Tu = raw.Tu === '' || raw.Tu == null ? null : num(raw.Tu);
  const Nu = num(raw.Nu, 0);

  // --- validation ----------------------------------------------------
  if (bw <= 0) errors.push('Web width bw must be greater than zero.');
  if (h <= 0) errors.push('Overall depth h must be greater than zero.');
  if (fc <= 0) errors.push("Concrete strength f'c must be greater than zero.");
  if (fy <= 0) errors.push('Steel yield strength fy must be greater than zero.');
  if (As <= 0) errors.push('Tension steel area As must be greater than zero.');
  if (d <= 0 || d >= h) errors.push(`Effective depth d = ${r(d, 2)} cm is not inside the section.`);
  if (dc <= 0 || dc >= h) errors.push(`Compression steel depth d' = ${r(dc, 2)} cm is not inside the section.`);
  if (sectionType === 'T' && (bf < bw || hf <= 0)) {
    errors.push('For a T-section, bf must be ≥ bw and hf must be greater than zero.');
  }
  if (s < 0) errors.push('Stirrup spacing s cannot be negative.');
  if (errors.length) return { ok: false, errors };

  const geom = { bw, h, bf, hf, sectionType };
  const Ag = sectionType === 'T' ? bw * h + (bf - bw) * hf : bw * h;

  const flex = flexure({
    fc, fy, fyc, Es, As, Asc, d, dc, dt, geom, Mu,
    deductConcrete: raw.deductConcrete !== false,
  });
  if (!flex.ok) return { ok: false, errors: [flex.error] };

  const shr = shear({ fc, fyt, lambda, bw, d, As, Av, s, Nu, Ag, Vu });

  const tor = torsion({
    fc, fy, fyt, lambda, bw, h, cover, dbStirrup, At, s, Al, d, Av,
    Vu, Tu, Vc: num(shr.Vc),
  });

  const allChecks = [
    ...flex.checks,
    ...shr.checks,
    ...(tor.ok ? tor.checks : []),
  ];

  return {
    ok: true,
    inputs: {
      sectionType, bw, h, bf, hf, cover, fc, fy, fyc, fyt, Es, lambda,
      As, Asc, Av, At, Al, s, d, dt, dc, Ag: r(Ag, 1),
      Mu, Vu, Tu, Nu, nLayers, dbMain, dbComp, dbStirrup,
    },
    flexure: flex,
    shear: shr,
    torsion: tor,
    summary: {
      phiMn: flex.phiMn,
      phiVn: shr.phiVn,
      phiTn: tor.ok ? tor.phiTn : null,
      allPass: allChecks.every((c) => c.pass),
      failed: allChecks.filter((c) => !c.pass).map((c) => c.label),
    },
  };
}

module.exports = { analyze, beta1, MPA_TO_KSC, C };
