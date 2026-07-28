# RC Beam Section Capacity — ACI 318-19

Web app that computes the **flexural, shear and torsional capacity** of a reinforced-concrete
beam section per **ACI 318-19**, using a SQLite database of **TIS 20** and **TIS 24** reinforcing bars.

Zero npm dependencies — uses Node's built-in `node:http` and `node:sqlite`.

## Run

```bash
npm run seed && npm start
```

Then open <http://localhost:3000>. `npm run seed` only needs to be run once; it builds `db/rebar.db`.

Requires Node **≥ 22.13** (for unflagged `node:sqlite`).

## Units

Metric-gravitational (kg · m) throughout:

| Quantity | Unit |
|---|---|
| Length / section dimensions | cm |
| Force, shear | kg |
| Stress (f′c, fy, fyt, Es) | ksc = kg/cm² |
| Moment, torsion | kg·m |
| Area | cm² |

ACI 318-19 states its coefficients in SI (MPa, N, mm). Every one is converted in
[`src/aci318.js`](src/aci318.js) through two explicit factors so the origin of each number stays
traceable: a coefficient multiplying `√f′c` scales by `√10.19716 = 3.1933`, and a coefficient
multiplying a plain stress scales by `10.19716`.

## Rebar database

`db/rebar.db` — three tables: `standards`, `grades`, `bars`.

| Standard | Type | Sizes | Grades |
|---|---|---|---|
| **TIS 20** (มอก. 20) | Round / plain, `RB` | 6, 8, 9, 10, 12, 15, 19, 25 mm | SR24, SR30 |
| **TIS 24** (มอก. 24) | Deformed, `DB` | 10, 12, 16, 20, 25, 28, 32, 36, 40 mm | SD30, SD40, SD50, SD40W, SD50W |

Areas are `πd²/4`; nominal mass is `0.006165·d²` kg/m (7850 kg/m³). Selecting a grade in the UI
drives `fy` / `fyt`; selecting a bar size drives `As`, `A′s`, `Av`, `At` and the bar diameters used
for the automatic effective-depth calculation.

## What is computed

**Flexure — §22.2.** Strain compatibility with εcu = 0.003 and the equivalent rectangular stress
block; the neutral axis is found by bisection so singly reinforced, doubly reinforced and
over-reinforced sections are all handled without special-casing. Compression steel may optionally
deduct 0.85f′c for displaced concrete. Rectangular and T-sections (with the stress block crossing
the flange). φ from Table 21.2.2 with the εty + 0.003 transition. Checks As,min (9.6.1.2) and
εt ≥ 0.004 (9.3.3.1).

**Shear — §22.5.** Vc from Table 22.5.5.1 — expression (a) when Av ≥ Av,min, expression (c) with
the size-effect factor λs when it is not — capped at 0.42λ√f′c·bw·d, with the axial term Nu/(6Ag).
Vs = Av·fyt·d/s limited by 22.5.1.2. Checks Av,min (Table 9.6.3.4) and maximum spacing
(Table 9.7.6.2.2). φ = 0.75.

**Torsion — §22.7.** Acp, pcp, Aoh, ph, Ao = 0.85Aoh from the geometry, cover and stirrup diameter.
Threshold torsion Tth and cracking torsion Tcr; Tn = min(stirrup-governed, longitudinal-governed) at
θ = 45°. Checks Al,req and Al,min (9.6.4.3), combined (Av + 2At)/s (9.6.4.2), torsional spacing
(9.7.6.3.3), and the solid-section adequacy interaction of 22.7.7.1. Torsion is taken on the web
rectangle bw × h, which is conservative for T-sections.

## Verification

```bash
node src/verify.js
```

Compares 17 engine outputs against closed-form hand calculations for a reference section
(30 × 60 cm, f′c 240 ksc, 4-DB20 SD40, RB9 SR24 stirrups @ 150), plus behavioural checks that an
over-reinforced section is classified compression-controlled and that adding compression steel
increases φMn. All values agree to better than 0.1 %.

## API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/catalog` | standards + grades + bars in one payload |
| GET | `/api/standards` | list of standards |
| GET | `/api/bars?standard=TIS24` | bar sizes for a standard |
| GET | `/api/grades?standard=TIS24` | steel grades for a standard |
| POST | `/api/calc` | JSON section definition → full capacity report |

## Layout

```
server.js          HTTP server, static files, DB queries, /api/calc
src/aci318.js      the code engine — all ACI 318-19 provisions live here
src/verify.js      hand-calculation regression check
db/seed.js         builds db/rebar.db from the TIS 20 / TIS 24 tables
public/            index.html, app.js, styles.css
```

## Scope

Analysis of a single section: it reports capacity for reinforcement you specify, it does not
size reinforcement for you. Not covered: development length and anchorage, deflection and
serviceability, prestressing, deep beams and strut-and-tie, shear friction, or seismic detailing
of Chapter 18. Results should be checked by a licensed engineer before use in design.
