/**
 * Backend Google Sheets du parrainage (index.html).
 *
 * À coller dans un projet Apps Script lié à une feuille Google Sheets, puis à
 * déployer en « Application Web » (exécuter en tant que : moi, accès : tout le
 * monde). Voir README.md.
 *
 * Propriété de script conseillée : ADMIN_KEY, le code demandé aux organisateurs
 * pour voir les inscrits, régler le bot et enregistrer les binômes.
 */

var SHEET_STUDENTS = 'Etudiants';
var SHEET_PAIRS = 'Binomes';
var SHEET_SETTINGS = 'Reglages';
var STUDENT_COLS = ['id', 'createdAt', 'role', 'lastName', 'firstName', 'phone', 'email', 'studentId', 'level', 'capacity',
  'residence', 'region', 'city', 'highschool', 'bac', 'languages', 'interests', 'mode', 'notes'];
var LIST_COLS = ['languages', 'interests'];
// movedAt / previousParrainId : renseignés quand un organisateur change le parrain d'un binôme.
var PAIR_COLS = ['id', 'parrainId', 'filleulId', 'score', 'createdAt', 'movedAt', 'previousParrainId'];

function doGet(e) {
  var p = (e && e.parameter) || {};
  // Réglages publics : le formulaire en a besoin (université, filière, lycées).
  if (p.action === 'config') return json_({ ok: true, settings: readSettings_() });
  // Résultats publics : un·e étudiant·e ne voit que son propre binôme, à partir de son numéro.
  if (p.action === 'lookup') return json_(lookup_(p.phone));
  if (!checkKey_(p.key)) return json_({ ok: false, error: 'Code organisateur invalide' });
  return json_({
    ok: true,
    settings: readSettings_(),
    students: readRows_(SHEET_STUDENTS, STUDENT_COLS).map(parseStudent_),
    pairs: readRows_(SHEET_PAIRS, PAIR_COLS).map(function (x) { x.score = Number(x.score) || 0; return x; })
  });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.action === 'register') return json_(register_(body.data || {}));
    if (!checkKey_(body.key)) return json_({ ok: false, error: 'Code organisateur invalide' });
    switch (body.action) {
      case 'setPairs':
        writeRows_(SHEET_PAIRS, PAIR_COLS, body.pairs || []);
        return json_({ ok: true });
      case 'saveSettings':
        var sh = sheet_(SHEET_SETTINGS, ['settings']);
        sh.getRange(2, 1).setValue(JSON.stringify(body.settings || {}));
        return json_({ ok: true });
      case 'delete':
        var id = String(body.id);
        writeRows_(SHEET_STUDENTS, STUDENT_COLS, readRows_(SHEET_STUDENTS, STUDENT_COLS).filter(function (s) { return s.id !== id; }));
        writeRows_(SHEET_PAIRS, PAIR_COLS, readRows_(SHEET_PAIRS, PAIR_COLS).filter(function (x) { return x.parrainId !== id && x.filleulId !== id; }));
        return json_({ ok: true });
      default:
        return json_({ ok: false, error: 'Action inconnue' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

function register_(d) {
  if (readSettings_().registrationsClosed) return { ok: false, error: 'Les inscriptions sont fermées pour le moment.' };
  // « both » : étudiant·e (souvent en L2) qui cherche un parrain et parraine à la fois.
  var role = ['parrain', 'both'].indexOf(d.role) !== -1 ? d.role : 'filleul';
  var s = {};
  STUDENT_COLS.forEach(function (c) { s[c] = LIST_COLS.indexOf(c) !== -1 ? toList_(d[c]).join('; ') : clean_(d[c]); });
  s.id = Utilities.getUuid();
  s.createdAt = new Date().toISOString();
  s.role = role;
  s.email = s.email.toLowerCase();
  s.phone = normalizePhone_(d.phone);
  var levels = { filleul: ['L1', 'L2'], parrain: ['L2', 'L3', 'M1', 'M2'], both: ['L2', 'L3', 'M1'] }[role];
  s.level = levels.indexOf(s.level) !== -1 ? s.level : levels[0];
  s.capacity = role === 'filleul' ? '0' : String(Math.min(3, Math.max(1, Number(d.capacity) || 1)));

  if (!s.firstName || !s.lastName || !s.residence) {
    return { ok: false, error: 'Champs obligatoires manquants' };
  }
  if (!s.phone) return { ok: false, error: 'Numéro WhatsApp ivoirien invalide' };
  var dup = duplicateOf_(s, readRows_(SHEET_STUDENTS, STUDENT_COLS).map(parseStudent_));
  if (dup) return { ok: false, error: dup };

  sheet_(SHEET_STUDENTS, STUDENT_COLS).appendRow(STUDENT_COLS.map(function (c) { return asText_(s[c]); }));
  return { ok: true };
}

function lookup_(rawPhone) {
  if (!readSettings_().resultsPublished) return { ok: true, published: false };
  var phone = normalizePhone_(rawPhone);
  if (!phone) return { ok: false, error: 'Numéro WhatsApp ivoirien invalide' };
  var students = readRows_(SHEET_STUDENTS, STUDENT_COLS).map(parseStudent_);
  var me = null, byId = {};
  students.forEach(function (s) {
    byId[s.id] = s;
    if (s.phone === phone) me = s;
  });
  if (!me) return { ok: true, published: true, found: false };
  var pairs = readRows_(SHEET_PAIRS, PAIR_COLS);
  // Seules les informations utiles pour se contacter sont renvoyées.
  function contact(s) {
    return { firstName: s.firstName, lastName: s.lastName, level: s.level, phone: s.phone, residence: s.residence };
  }
  return {
    ok: true, published: true, found: true,
    me: { firstName: me.firstName, role: me.role, level: me.level },
    parrains: pairs.filter(function (x) { return x.filleulId === me.id && byId[x.parrainId]; })
      .map(function (x) { return contact(byId[x.parrainId]); }),
    filleuls: pairs.filter(function (x) { return x.parrainId === me.id && byId[x.filleulId]; })
      .map(function (x) { return contact(byId[x.filleulId]); })
  };
}

// Une seule inscription par personne : même numéro, même nom et prénoms (dans
// n'importe quel ordre, sans accents), même email ou même matricule.
function duplicateOf_(s, students) {
  var name = nameKey_(s.lastName, s.firstName);
  var email = String(s.email || '').trim().toLowerCase();
  var sid = String(s.studentId || '').replace(/\s+/g, '').toLowerCase();
  var end = ' Une seule inscription par personne. Pour être à la fois filleul·e et parrain, choisis « Les deux ». En cas d\'erreur, contacte les organisateurs.';
  for (var i = 0; i < students.length; i++) {
    var x = students[i];
    if (x.phone && x.phone === s.phone) return 'Ce numéro WhatsApp est déjà inscrit.' + end;
    if (name && nameKey_(x.lastName, x.firstName) === name) return 'Une personne avec ce nom et ces prénoms est déjà inscrite.' + end;
    if (email && String(x.email || '').trim().toLowerCase() === email) return 'Cette adresse email est déjà inscrite.' + end;
    if (sid && String(x.studentId || '').replace(/\s+/g, '').toLowerCase() === sid) return 'Ce matricule est déjà inscrit.' + end;
  }
  return '';
}

function nameKey_(lastName, firstName) {
  var words = (String(lastName || '') + ' ' + String(firstName || '')).toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(String);
  return words.sort().join(' ');
}

function readSettings_() {
  var sh = sheet_(SHEET_SETTINGS, ['settings']);
  var raw = sh.getLastRow() >= 2 ? String(sh.getRange(2, 1).getValue()) : '';
  try { return raw ? JSON.parse(raw) : {}; } catch (e) { return {}; }
}

function parseStudent_(s) {
  s.capacity = Number(s.capacity) || 0;
  s.phone = normalizePhone_(s.phone) || s.phone;
  LIST_COLS.forEach(function (c) { s[c] = s[c] ? s[c].split(/\s*;\s*/) : []; });
  return s;
}

// Numéro ivoirien : 10 chiffres, avec ou sans l'indicatif +225.
function normalizePhone_(raw) {
  var d = String(raw || '').replace(/\D/g, '');
  if (d.length === 13 && d.indexOf('225') === 0) d = d.slice(3);
  if (d.length === 15 && d.indexOf('00225') === 0) d = d.slice(5);
  if (!/^(01|05|07|21|25|27)\d{8}$/.test(d)) return '';
  return '+225 ' + d.replace(/(\d{2})(?=\d)/g, '$1 ');
}

function checkKey_(key) {
  var expected = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY') || '';
  return !expected || key === expected;
}

function toList_(v) {
  return (Array.isArray(v) ? v : []).map(clean_).filter(String).slice(0, 30);
}

function clean_(v) {
  return String(v == null ? '' : v).trim().slice(0, 500);
}

function sheet_(name, cols) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    // Tout en texte : évite que Sheets transforme les téléphones ou les dates.
    sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function readRows_(name, cols) {
  var sh = sheet_(name, cols);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var range = sh.getRange(2, 1, last - 1, cols.length);
  var formulas = range.getFormulas();
  return range.getValues().map(function (row, r) {
    var o = {};
    cols.forEach(function (c, i) {
      o[c] = String(row[i]);
      // Anciennes lignes : « +225 07… » avait été pris pour une formule (#ERROR!).
      // On récupère le texte saisi à partir de la formule.
      if (formulas[r][i] && /^#/.test(o[c])) o[c] = formulas[r][i].replace(/^=/, '');
    });
    return o;
  });
}

function writeRows_(name, cols, rows) {
  var sh = sheet_(name, cols);
  // Les colonnes ajoutées après la création de l'onglet reçoivent aussi leur titre.
  sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, cols.length).clearContent();
  if (!rows.length) return;
  var values = rows.map(function (r) {
    return cols.map(function (c) { return asText_(r[c]); });
  });
  sh.getRange(2, 1, values.length, cols.length).setNumberFormat('@').setValues(values);
}

// Force Sheets à garder la valeur comme du texte : sans l'apostrophe, « +225 07… »
// ou un texte commençant par « = » serait interprété comme une formule.
function asText_(v) {
  v = String(v == null ? '' : v);
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
