/**
 * WhatsApp Campaign CRM ↔ Google Sheets.
 *
 * Adds a "CRM" menu to the sheet with two items:
 *   • Fill last send dates   — asks the CRM about the numbers in the selected column and writes,
 *                               next to them, the status, the last send date, the last label and
 *                               how many sends in the last 30 days. Changes nothing in the CRM.
 *   • Mark as sent today     — tells the CRM that the numbers in the selected column were sent
 *                               today's campaign, with the label you type. Run it AFTER sending.
 *
 * Setup (once per sheet):
 *   1. Extensions → Apps Script, paste this whole file, save.
 *   2. Project Settings (gear) → Script Properties → add CRM_API_KEY = the key from the CRM
 *      (Automation → API keys; scopes contacts:read and usage:write). Never put the key in a cell.
 *   3. Reload the sheet; the CRM menu appears.
 *
 * Use: open the tab, then pick the menu item. The numbers are read from column C of that tab, row 2
 * down to the last filled row (change PHONE_COLUMN below if the sheet differs). "Fill last send dates"
 * skips rows that already have a CRM status in column D, so new rows added later are the only ones
 * asked about; clear column D to check everything again. Numbers are never
 * changed; the CRM only matches them. "Fill last send dates" writes into columns D to I. 5,000 numbers go per request; there
 * is no upper limit. Google stops a script after 6 minutes: if that happens, run the same item on
 * the same selection again and it carries on from the last finished group.
 */

var CRM_BASE = 'https://api.crm.example.com/v1';
var CHUNK = 5000;

function onOpen() {
  SpreadsheetApp.getUi().createMenu('CRM')
    .addItem('Fill last send dates', 'crmFillLastSendDates')
    .addItem('Mark as sent today', 'crmMarkAsSentToday')
    .addToUi();
}

function crmKey_() {
  var key = PropertiesService.getScriptProperties().getProperty('CRM_API_KEY');
  if (!key) throw new Error('Add CRM_API_KEY under Project Settings → Script Properties first.');
  return key;
}

function crmPost_(path, body) {
  var res = UrlFetchApp.fetch(CRM_BASE + path, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(body),
    headers: { 'x-api-key': crmKey_() }, muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  var text = res.getContentText();
  if (code >= 300) {
    var detail = text;
    try { var p = JSON.parse(text); detail = p.detail || p.title || text; } catch (e) {}
    throw new Error('CRM said ' + code + ': ' + detail);
  }
  return JSON.parse(text);
}

var PHONE_COLUMN = 'C';   // the column that holds the mobile numbers, on the open tab
var FIRST_DATA_ROW = 2;   // row 1 is the header
var RESULT_COLUMN = 'D';  // "Fill last send dates" writes six columns starting here (D, E, F, G, H, I)

/**
 * Column C of the open tab, from row 2 to the last filled row; blank cells are skipped. With
 * skipAnswered, rows whose CRM status cell (column D) already holds a value are skipped too, so
 * "Fill last send dates" only asks about the rows added since the last run.
 */
function selectedNumbers_(skipAnswered) {
  var sheet = SpreadsheetApp.getActiveSheet();
  var lastRow = sheet.getLastRow();
  if (lastRow < FIRST_DATA_ROW) throw new Error('Column ' + PHONE_COLUMN + ' has no numbers below the header.');
  var range = sheet.getRange(PHONE_COLUMN + FIRST_DATA_ROW + ':' + PHONE_COLUMN + lastRow);
  var values = range.getDisplayValues();
  var answered = skipAnswered ? sheet.getRange(RESULT_COLUMN + FIRST_DATA_ROW + ':' + RESULT_COLUMN + lastRow).getDisplayValues() : null;
  var out = [];
  var skipped = 0;
  for (var i = 0; i < values.length; i++) {
    var v = String(values[i][0] || '').trim();
    if (!v) continue;
    if (answered && String(answered[i][0] || '').trim()) { skipped++; continue; }
    out.push({ row: i, phone: v });
  }
  if (!out.length) throw new Error(skipped ? 'Every number in column ' + PHONE_COLUMN + ' already has a CRM status. Clear column ' + RESULT_COLUMN + ' to check them again.' : 'Column ' + PHONE_COLUMN + ' has no numbers.');
  return { range: range, items: out, skipped: skipped };
}

/**
 * Google stops a script after 6 minutes. Each finished group of 5,000 is remembered per sheet,
 * selection and action, so running the same menu item again on the same selection carries on
 * from where it stopped instead of starting over. The memory is cleared when the job finishes.
 */
function progressKey_(action, range) {
  return 'progress:' + action + ':' + range.getSheet().getSheetId() + ':' + range.getA1Notation();
}
function readProgress_(key) {
  var raw = PropertiesService.getDocumentProperties().getProperty(key);
  return raw ? JSON.parse(raw) : null;
}
function writeProgress_(key, value) {
  if (value === null) PropertiesService.getDocumentProperties().deleteProperty(key);
  else PropertiesService.getDocumentProperties().setProperty(key, JSON.stringify(value));
}

function chunks_(arr) {
  var out = [];
  for (var i = 0; i < arr.length; i += CHUNK) out.push(arr.slice(i, i + CHUNK));
  return out;
}

function crmFillLastSendDates() {
  var ui = SpreadsheetApp.getUi();
  var sel = selectedNumbers_(true);
  var sheet = sel.range.getSheet();
  var firstRow = sel.range.getRow();
  var col = sheet.getRange(RESULT_COLUMN + '1').getColumn();
  // Six columns from RESULT_COLUMN: Status, Last sent, Last label, Sends in 30 days, Days since last sent, Last WABA number.
  var header = sheet.getRange(Math.max(1, firstRow - 1), col, 1, 6);
  if (firstRow > 1) {
    // Fills only the header cells that are empty, so a sheet set up with fewer columns gains the new ones.
    var titles = ['CRM status', 'Last sent', 'Last label', 'Sends (30 days)', 'Days since last sent', 'Last WABA number'];
    var current = header.getValues()[0];
    header.setValues([titles.map(function (t, i) { return current[i] === '' || current[i] === null ? t : current[i]; })]);
  }
  var todayIst = new Date(Utilities.formatDate(new Date(), 'Asia/Kolkata', 'yyyy-MM-dd') + 'T00:00:00+05:30');
  var key = progressKey_('fill', sel.range);
  var saved = readProgress_(key) || { done: 0, totals: { ok: 0, unsubscribed: 0, customer: 0, notInCrm: 0, invalid: 0 } };
  var totals = saved.totals;
  var parts = chunks_(sel.items);
  if (saved.done) SpreadsheetApp.getActiveSpreadsheet().toast('Carrying on from ' + (saved.done * CHUNK) + ' of ' + sel.items.length);
  for (var p = saved.done; p < parts.length; p++) {
    var part = parts[p];
    var res = crmPost_('/contacts/usage/lookup', { phones: part.map(function (x) { return x.phone; }) });
    // Written group by group, so a cut-off run leaves the finished groups in the sheet.
    var firstIdx = part[0].row, lastIdx = part[part.length - 1].row;
    var rows = [];
    for (var r = firstIdx; r <= lastIdx; r++) rows.push(['', '', '', '', '', '']);
    for (var i = 0; i < res.rows.length; i++) {
      var x = res.rows[i];
      var last = x.lastSentAt ? new Date(x.lastSentAt) : null;
      // Whole calendar days (India time) between the last send and today; a send earlier today is 0.
      var lastIst = last ? new Date(Utilities.formatDate(last, 'Asia/Kolkata', 'yyyy-MM-dd') + 'T00:00:00+05:30') : null;
      var daysAgo = lastIst ? Math.round((todayIst - lastIst) / 86400000) : '';
      rows[part[i].row - firstIdx] = [x.status, last || '', x.lastLabel || '', x.sendsLast30Days, daysAgo, x.lastWabaNumber || ''];
    }
    sheet.getRange(firstRow + firstIdx, col, rows.length, 6).setValues(rows);
    for (var k in totals) totals[k] += res.counts[k] || 0;
    writeProgress_(key, { done: p + 1, totals: totals });
    SpreadsheetApp.getActiveSpreadsheet().toast('Checked ' + Math.min((p + 1) * CHUNK, sel.items.length) + ' of ' + sel.items.length);
  }
  writeProgress_(key, null);
  sheet.getRange(firstRow, col + 1, sel.range.getNumRows(), 1).setNumberFormat('dd-mm-yyyy hh:mm');
  ui.alert('Done', sel.items.length + ' numbers checked' + (sel.skipped ? ' (' + sel.skipped + ' already had a status and were left alone)' : '') + '.\n\nOK to message: ' + totals.ok + '\nUnsubscribed: ' + totals.unsubscribed + '\nCustomers: ' + totals.customer + '\nNot in the CRM: ' + totals.notInCrm + '\nNot a number: ' + totals.invalid, ui.ButtonSet.OK);
}

function crmMarkAsSentToday() {
  var ui = SpreadsheetApp.getUi();
  var sel = selectedNumbers_();
  var key = progressKey_('mark', sel.range);
  var saved = readProgress_(key);
  var label;
  if (saved) {
    var cont = ui.alert('Carry on?', 'An earlier "Mark as sent" for this selection stopped at ' + (saved.done * CHUNK) + ' of ' + sel.items.length + ' (label "' + saved.label + '"). Continue from there?', ui.ButtonSet.YES_NO);
    if (cont !== ui.Button.YES) { writeProgress_(key, null); saved = null; }
  }
  if (saved) label = saved.label;
  else {
    var ask = ui.prompt('Mark as sent', 'Label for this send (for example 02-10-2026 - 11 AM):', ui.ButtonSet.OK_CANCEL);
    if (ask.getSelectedButton() !== ui.Button.OK) return;
    label = ask.getResponseText().trim();
    if (!label) { ui.alert('A label is needed so the log says which campaign this was.'); return; }
    var sure = ui.alert('Mark ' + sel.items.length + ' numbers from column ' + PHONE_COLUMN + ' of "' + SpreadsheetApp.getActiveSheet().getName() + '" as sent "' + label + '" today?', 'This stamps them in the CRM so cooldown and the daily skip see it. Only do this after the campaign has gone out.', ui.ButtonSet.YES_NO);
    if (sure !== ui.Button.YES) return;
    saved = { done: 0, label: label, totals: { marked: 0, alreadyMarked: 0, unsubscribed: 0, notInCrm: 0, invalid: 0 }, unsub: [] };
  }
  var totals = saved.totals;
  var unsub = saved.unsub;
  var parts = chunks_(sel.items);
  for (var p = saved.done; p < parts.length; p++) {
    var res = crmPost_('/contacts/usage/mark', { phones: parts[p].map(function (x) { return x.phone; }), label: label });
    for (var k in totals) totals[k] += res[k] || 0;
    unsub = unsub.concat(res.unsubscribedPhones || []);
    writeProgress_(key, { done: p + 1, label: label, totals: totals, unsub: unsub.slice(0, 200) });
    SpreadsheetApp.getActiveSpreadsheet().toast('Marked ' + Math.min((p + 1) * CHUNK, sel.items.length) + ' of ' + sel.items.length);
  }
  writeProgress_(key, null);
  var msg = 'Marked: ' + totals.marked + '\nAlready marked today: ' + totals.alreadyMarked + '\nNot in the CRM: ' + totals.notInCrm + '\nNot a number: ' + totals.invalid;
  if (unsub.length) msg += '\n\nUNSUBSCRIBED numbers were in this list (' + unsub.length + '). They were stamped so the record is true, but they must not be sent to:\n' + unsub.slice(0, 20).join('\n') + (unsub.length > 20 ? '\n…' : '');
  ui.alert('Done', msg, ui.ButtonSet.OK);
}
