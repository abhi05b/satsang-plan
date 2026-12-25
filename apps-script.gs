// Shared store for the content plan page. Paste into the Google Sheet: Extensions > Apps Script, replace everything
// in Code.gs with this file, set PASSCODE below, then Deploy > New deployment > Web app:
//   Execute as: Me     Who has access: Anyone
// Copy the web app URL into config.js on the page.
//
// The sheet keeps only what people change on the page (one row per item, by id). PASSCODE must be the page's own
// password: reading and changing both need it. Each change records who made it and when.

const PASSCODE = 'CHANGE-THIS-PASSCODE';
const SHEET = 'Plan';
const COLS = ['id', 'order', 'date', 'time', 'status', 'approved', 'approved_by', 'published_on', 'link', 'notes',
  'updated_at', 'updated_by'];
const EDITABLE = ['order', 'date', 'time', 'status', 'approved', 'approved_by', 'published_on', 'link', 'notes'];

function sheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(SHEET);
  if (!sh) {
    sh = ss.insertSheet(SHEET);
    sh.getRange(1, 1, 1000, COLS.length).setNumberFormat('@'); // plain text: no dates or numbers guessed
    sh.getRange(1, 1, 1, COLS.length).setValues([COLS]).setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function rows_(sh) {
  const v = sh.getDataRange().getValues();
  const h = v.shift();
  return v.filter(r => r[0] !== '').map(r => {
    const o = {};
    h.forEach((k, i) => { o[k] = r[i] === '' ? null : String(r[i]); });
    return o;
  });
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function clean_(x) {
  let s = String(x == null ? '' : x).slice(0, 2000);
  if (/^[=+\-@]/.test(s)) s = "'" + s; // never let page text become a formula
  return s;
}

function doGet() {
  return out_({ok: false, error: 'passcode'}); // reading goes through doPost, with the password
}

function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ok: false, error: 'bad request'}); }
  if (String(body.pass || '') !== PASSCODE) return out_({ok: false, error: 'passcode'});
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sh = sheet_();
    const v = sh.getDataRange().getValues();
    const h = v[0];
    const at = {};
    for (let i = 1; i < v.length; i++) at[v[i][0]] = i + 1;
    const now = Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd HH:mm');
    (body.updates || []).slice(0, 200).forEach(u => {
      const id = clean_(u.id);
      if (!id) return;
      let row = at[id];
      if (!row) {
        row = sh.getLastRow() + 1;
        sh.getRange(row, 1).setValue(id);
        at[id] = row;
      }
      Object.keys(u.set || {}).forEach(k => {
        if (EDITABLE.indexOf(k) < 0) return;
        sh.getRange(row, h.indexOf(k) + 1).setValue(clean_(u.set[k]));
      });
      sh.getRange(row, h.indexOf('updated_at') + 1).setValue(now);
      sh.getRange(row, h.indexOf('updated_by') + 1).setValue(clean_(body.who));
    });
    return out_({ok: true, rows: rows_(sh)});
  } finally {
    lock.releaseLock();
  }
}
