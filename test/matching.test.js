const test = require('node:test');
const assert = require('node:assert');
const M = require('../matching.js');

function p(id, extra) { return Object.assign({ id, role: 'parrain', capacity: 1 }, extra); }
function f(id, extra) { return Object.assign({ id, role: 'filleul' }, extra); }
const only = (id, rule, weight = 5) => {
  const s = {};
  M.CRITERIA.forEach(c => { s[c.id] = { rule: 'ignore', weight: 0 }; });
  s[id] = { rule, weight };
  return s;
};

test('même lycée rapporte le poids du critère, sans tenir compte des accents ni de la casse', () => {
  const r = M.score(p('a', { highschool: 'Lycée Sainte-Marie de Cocody' }), f('b', { highschool: 'lycee sainte marie de cocody' }), only('highschool', 'same', 8));
  assert.strictEqual(r.score, 8);
  assert.deepStrictEqual(r.reasons.map(x => x.label), ['Même lycée']);
});

test("« de préférence différent » récompense des régions d'origine différentes", () => {
  const s = only('region', 'different', 4);
  assert.strictEqual(M.score(p('a', { region: 'Poro' }), f('b', { region: 'Gbêkê' }), s).score, 4);
  assert.strictEqual(M.score(p('a', { region: 'Gbêkê' }), f('b', { region: 'Gbêkê' }), s).score, 0);
});

test('un critère obligatoire non respecté interdit le binôme', () => {
  const s = only('residence', 'required');
  assert.strictEqual(M.score(p('a', { residence: 'A' }), f('b', { residence: 'B' }), s).ok, false);
  assert.strictEqual(M.score(p('a', { residence: 'A' }), f('b', {}), s).ok, false);
  assert.strictEqual(M.score(p('a', { residence: 'A' }), f('b', { residence: 'a' }), s).ok, true);
});

test('les listes comptent les éléments communs, plafonnés à 3', () => {
  const s = only('interests', 'same', 2);
  const r = M.score(p('a', { interests: ['Sport', 'Musique', 'Lecture', 'Cuisine'] }),
    f('b', { interests: 'sport; musique; lecture; cuisine' }), s);
  assert.strictEqual(r.score, 6);
});

test('le bot ne laisse personne de côté pour un seul meilleur couple', () => {
  // Un glouton associerait P1-F1 (meilleur score) et laisserait F2, compatible seulement avec P1.
  const settings = only('interests', 'same', 3);
  settings.mode = { rule: 'required', weight: 0 };
  const students = [
    p('P1', { mode: 'les-deux', interests: ['a', 'b', 'c'] }),
    p('P2', { mode: 'presentiel' }),
    f('F1', { mode: 'presentiel', interests: ['a', 'b', 'c'] }),
    f('F2', { mode: 'distanciel' }),
  ];
  const r = M.match(students, [], settings);
  assert.strictEqual(r.unmatched.length, 0);
  assert.deepStrictEqual(Object.fromEntries(r.added.map(x => [x.filleulId, x.parrainId])), { F1: 'P2', F2: 'P1' });
});

test('le bot respecte les obligations et la capacité des parrains', () => {
  const settings = only('residence', 'required');
  const students = [
    p('P1', { residence: 'A', capacity: 2 }),
    p('P2', { residence: 'B' }),
    f('F1', { residence: 'A' }), f('F2', { residence: 'A' }), f('F3', { residence: 'A' }), f('F4', { residence: 'B' }),
  ];
  const r = M.match(students, [], settings);
  const pairs = Object.fromEntries(r.added.map(x => [x.filleulId, x.parrainId]));
  assert.strictEqual(pairs.F4, 'P2');
  assert.strictEqual(r.added.filter(x => x.parrainId === 'P1').length, 2);
  assert.deepStrictEqual(r.unmatched.map(x => x.id).length, 1);
});

test('les binômes existants sont conservés, sauf en recalcul complet', () => {
  const students = [p('P1', { residence: 'A' }), p('P2', { residence: 'B' }), f('F1', { residence: 'B' })];
  const existing = [{ parrainId: 'P1', filleulId: 'F1' }];
  assert.strictEqual(M.match(students, existing, only('residence', 'same')).added.length, 0);
  const r = M.match(students, existing, only('residence', 'same'), { reset: true });
  assert.deepStrictEqual(r.added.map(x => x.parrainId), ['P2']);
});

test('les filleul·es sont répartis entre les parrains avant de remplir un même parrain', () => {
  const students = [p('P1', { capacity: 3 }), p('P2', { capacity: 3 }), f('F1'), f('F2')];
  const r = M.match(students, [], only('residence', 'same'));
  assert.deepStrictEqual(r.added.map(x => x.parrainId).sort(), ['P1', 'P2']);
});

test('grand volume : 300 filleul·es et 150 parrains en moins de 5 s', () => {
  const residences = ['Marcory', 'Koumassi', 'Yopougon', 'Cocody'], countries = ['Poro', 'Gbêkê', 'San-Pédro', 'Tonkpi', 'Abidjan'];
  const students = [];
  for (let i = 0; i < 150; i++) students.push(p('P' + i, { capacity: 2, residence: residences[i % 4], region: countries[i % 5] }));
  for (let i = 0; i < 300; i++) students.push(f('F' + i, { residence: residences[i % 4], region: countries[(i * 7) % 5] }));
  const t = Date.now();
  const r = M.match(students, [], M.DEFAULT_SETTINGS);
  assert.ok(Date.now() - t < 5000);
  assert.strictEqual(r.added.length, 300);
});

test('un·e L2 « les deux » reçoit un parrain de niveau supérieur et parraine un·e L1', () => {
  const students = [
    p('P3', { level: 'L3' }),
    { id: 'B2', role: 'both', level: 'L2', capacity: 1 },
    f('F1', { level: 'L1' }),
  ];
  const r = M.match(students, [], only('residence', 'same'));
  assert.strictEqual(r.unmatched.length, 0);
  assert.deepStrictEqual(Object.fromEntries(r.added.map(x => [x.filleulId, x.parrainId])), { B2: 'P3', F1: 'B2' });
});

test('un parrain ne peut pas suivre un filleul de même niveau, ni lui-même', () => {
  const s = only('residence', 'same');
  assert.strictEqual(M.score(p('a', { level: 'L2' }), f('b', { level: 'L2' }), s).ok, false);
  const both = { id: 'x', role: 'both', level: 'L2' };
  assert.strictEqual(M.score(both, both, s).ok, false);
  assert.strictEqual(M.score(p('a', { level: 'M1' }), f('b', { level: 'L2' }), s).ok, true);
});

test('places de renfort : tous les filleul·es ont un parrain, répartis équitablement', () => {
  const students = [p('P1', { capacity: 1 }), p('P2', { capacity: 1 }), f('F1'), f('F2'), f('F3'), f('F4')];
  const sans = M.matchAll(students, [], only('residence', 'same'), { extraSlots: 0 });
  assert.strictEqual(sans.unmatched.length, 2);
  const avec = M.matchAll(students, [], only('residence', 'same'), { extraSlots: 1 });
  assert.strictEqual(avec.unmatched.length, 0);
  assert.strictEqual(avec.added.filter(x => x.extra).length, 2);
  const parParrain = {};
  avec.added.forEach(x => { parParrain[x.parrainId] = (parParrain[x.parrainId] || 0) + 1; });
  assert.deepStrictEqual(parParrain, { P1: 2, P2: 2 });
});

test('places de renfort : un parrain plus compatible ne prend pas tous les renforts', () => {
  const students = [
    p('P1', { capacity: 1, residence: 'Marcory' }), p('P2', { capacity: 1, residence: 'Koumassi' }),
    f('F1', { residence: 'Marcory' }), f('F2', { residence: 'Marcory' }), f('F3', { residence: 'Marcory' }), f('F4', { residence: 'Marcory' }),
  ];
  const r = M.matchAll(students, [], only('residence', 'same'), { extraSlots: 3 });
  const parParrain = {};
  r.added.forEach(x => { parParrain[x.parrainId] = (parParrain[x.parrainId] || 0) + 1; });
  assert.deepStrictEqual(parParrain, { P1: 2, P2: 2 });
});

test('places de renfort : les règles de niveau restent respectées', () => {
  const students = [p('P1', { level: 'L2', capacity: 1 }), f('F1', { level: 'L1' }), f('F2', { level: 'L2' })];
  const r = M.matchAll(students, [], only('residence', 'same'), { extraSlots: 2 });
  assert.deepStrictEqual(r.unmatched.map(x => x.id), ['F2']);
});

test('renforts « autant que nécessaire » : 1 parrain pour 7 filleul·es', () => {
  const students = [p('P1', { capacity: 1 })];
  for (let i = 1; i <= 7; i++) students.push(f('F' + i));
  const r = M.matchAll(students, [], only('residence', 'same'), { extraSlots: -1 });
  assert.strictEqual(r.unmatched.length, 0);
  assert.strictEqual(r.added.length, 7);
});

test('renforts « autant que nécessaire » : répartition équitable et règles de niveau respectées', () => {
  const students = [p('P1', { capacity: 1, level: 'L3' }), p('P2', { capacity: 1, level: 'L3' }), f('X', { level: 'L3' })];
  for (let i = 1; i <= 8; i++) students.push(f('F' + i, { level: 'L1' }));
  const r = M.matchAll(students, [], only('residence', 'same'), { extraSlots: -1 });
  assert.deepStrictEqual(r.unmatched.map(x => x.id), ['X']);
  const parParrain = {};
  r.added.forEach(x => { parParrain[x.parrainId] = (parParrain[x.parrainId] || 0) + 1; });
  assert.deepStrictEqual(parParrain, { P1: 4, P2: 4 });
});

test('les filleul·es prioritaires (restés seuls à la vague précédente) passent en premier', () => {
  const students = [p('P1', { capacity: 1, residence: 'Koumassi' }), f('OLD', { residence: 'Marcory' }), f('NEW', { residence: 'Koumassi' })];
  const sans = M.matchAll(students, [], only('residence', 'same', 5), { extraSlots: 0 });
  assert.deepStrictEqual(sans.added.map(x => x.filleulId), ['NEW']);
  const avec = M.matchAll(students, [], only('residence', 'same', 5), { extraSlots: 0, priority: { OLD: true } });
  assert.deepStrictEqual(avec.added.map(x => x.filleulId), ['OLD']);
});

test('répartition équitable : chaque parrain reçoit un·e filleul·e avant qu\'un autre en reçoive deux', () => {
  const students = [
    p('P1', { capacity: 3, residence: 'Marcory', bac: 'D' }), p('P2', { capacity: 3, residence: 'Yopougon' }), p('P3', { capacity: 3, residence: 'Abobo' }),
    f('F1', { residence: 'Marcory', bac: 'D' }), f('F2', { residence: 'Marcory', bac: 'D' }), f('F3', { residence: 'Marcory', bac: 'D' }),
  ];
  const r = M.matchAll(students, [], M.DEFAULT_SETTINGS, { extraSlots: 0 });
  const parParrain = {};
  r.added.forEach(x => { parParrain[x.parrainId] = (parParrain[x.parrainId] || 0) + 1; });
  assert.deepStrictEqual(parParrain, { P1: 1, P2: 1, P3: 1 });
});
