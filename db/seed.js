/*
 * Builds db/rebar.db : the TIS 20 / TIS 24 reinforcing bar database.
 * Run with:  npm run seed
 *
 * Units stored in the database
 *   nominal_dia_mm   mm
 *   area_cm2         cm^2
 *   perimeter_cm     cm
 *   mass_kg_per_m    kg/m
 *   fy, fu           ksc  (kg/cm^2)
 */

'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const DB_PATH = path.join(__dirname, 'rebar.db');

// Nominal mass of a round steel bar, 7850 kg/m^3  ->  0.006165 * d(mm)^2 kg/m
const massPerM = (d) => round(0.006165 * d * d, 3);
const areaCm2 = (d) => round((Math.PI * d * d) / 4 / 100, 4);
const perimCm = (d) => round((Math.PI * d) / 10, 3);

function round(x, n) {
  const f = 10 ** n;
  return Math.round(x * f) / f;
}

/* ------------------------------------------------------------------ *
 * TIS 20 - Round (plain) bars,  designation RB<dia>
 * TIS 24 - Deformed bars,       designation DB<dia>
 * ------------------------------------------------------------------ */
const TIS20_DIAMETERS = [6, 8, 9, 10, 12, 15, 19, 25];
const TIS24_DIAMETERS = [10, 12, 16, 20, 25, 28, 32, 36, 40];

const STANDARDS = [
  {
    code: 'TIS20',
    title: 'TIS 20 (มอก. 20) - Steel bars for reinforced concrete: round bars',
    bar_type: 'round',
    prefix: 'RB',
    description: 'Plain round bars. Commonly used for stirrups, ties and small-diameter reinforcement.',
  },
  {
    code: 'TIS24',
    title: 'TIS 24 (มอก. 24) - Steel bars for reinforced concrete: deformed bars',
    bar_type: 'deformed',
    prefix: 'DB',
    description: 'Deformed bars. Standard main flexural and torsional longitudinal reinforcement.',
  },
];

const GRADES = [
  // standard, name, fy(ksc), fu(ksc), notes
  ['TIS20', 'SR24', 2400, 3850, 'Round bar, min. yield 235 MPa / 2400 ksc'],
  ['TIS20', 'SR30', 3000, 4900, 'Round bar, min. yield 295 MPa / 3000 ksc'],
  ['TIS24', 'SD30', 3000, 4900, 'Deformed bar, min. yield 295 MPa / 3000 ksc'],
  ['TIS24', 'SD40', 4000, 5700, 'Deformed bar, min. yield 390 MPa / 4000 ksc'],
  ['TIS24', 'SD50', 5000, 6300, 'Deformed bar, min. yield 490 MPa / 5000 ksc'],
  ['TIS24', 'SD40W', 4000, 5700, 'Weldable deformed bar, min. yield 390 MPa / 4000 ksc'],
  ['TIS24', 'SD50W', 5000, 6300, 'Weldable deformed bar, min. yield 490 MPa / 5000 ksc'],
];

const SCHEMA = `
PRAGMA foreign_keys = ON;

DROP TABLE IF EXISTS bars;
DROP TABLE IF EXISTS grades;
DROP TABLE IF EXISTS standards;

CREATE TABLE standards (
  code        TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  bar_type    TEXT NOT NULL,
  prefix      TEXT NOT NULL,
  description TEXT
);

CREATE TABLE grades (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  standard_code TEXT NOT NULL REFERENCES standards(code),
  name          TEXT NOT NULL,
  fy_ksc        REAL NOT NULL,
  fu_ksc        REAL NOT NULL,
  notes         TEXT,
  UNIQUE (standard_code, name)
);

CREATE TABLE bars (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  standard_code  TEXT NOT NULL REFERENCES standards(code),
  designation    TEXT NOT NULL,
  nominal_dia_mm REAL NOT NULL,
  area_cm2       REAL NOT NULL,
  perimeter_cm   REAL NOT NULL,
  mass_kg_per_m  REAL NOT NULL,
  UNIQUE (standard_code, designation)
);

CREATE INDEX idx_bars_standard ON bars (standard_code, nominal_dia_mm);
CREATE INDEX idx_grades_standard ON grades (standard_code);
`;

function main() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  if (fs.existsSync(DB_PATH)) fs.rmSync(DB_PATH);

  const db = new DatabaseSync(DB_PATH);
  db.exec(SCHEMA);

  const insStd = db.prepare(
    'INSERT INTO standards (code, title, bar_type, prefix, description) VALUES (?, ?, ?, ?, ?)'
  );
  for (const s of STANDARDS) {
    insStd.run(s.code, s.title, s.bar_type, s.prefix, s.description);
  }

  const insGrade = db.prepare(
    'INSERT INTO grades (standard_code, name, fy_ksc, fu_ksc, notes) VALUES (?, ?, ?, ?, ?)'
  );
  for (const [std, name, fy, fu, notes] of GRADES) {
    insGrade.run(std, name, fy, fu, notes);
  }

  const insBar = db.prepare(
    `INSERT INTO bars (standard_code, designation, nominal_dia_mm, area_cm2, perimeter_cm, mass_kg_per_m)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const addBars = (code, prefix, diameters) => {
    for (const d of diameters) {
      insBar.run(code, `${prefix}${d}`, d, areaCm2(d), perimCm(d), massPerM(d));
    }
  };
  addBars('TIS20', 'RB', TIS20_DIAMETERS);
  addBars('TIS24', 'DB', TIS24_DIAMETERS);

  const counts = db.prepare('SELECT standard_code, COUNT(*) AS n FROM bars GROUP BY standard_code').all();
  db.close();

  console.log(`Created ${DB_PATH}`);
  for (const c of counts) console.log(`  ${c.standard_code}: ${c.n} bar sizes`);
  console.log(`  ${GRADES.length} steel grades`);
}

main();
