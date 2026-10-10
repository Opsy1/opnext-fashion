/**
 * backup-receiver.gs
 * ---------------------------------------------------------------------------
 * Receives one row at a time from the app's Firebase Cloud Functions and writes
 * it into this Google Spreadsheet, in real time.
 *
 * SETUP (do once)
 * 1. Open the Google Sheet that will hold the backup (create it first).
 * 2. Extensions -> Apps Script. Replace the contents of Code.gs with this file.
 * 3. Set SECRET below to a long random string. It MUST equal the Firebase
 *    secret SHEETS_WEBHOOK_SECRET (set with:
 *       firebase functions:secrets:set SHEETS_WEBHOOK_SECRET ).
 * 4. If this script is NOT bound to the Sheet, paste the Sheet id into
 *    SPREADSHEET_ID (the long id in its URL). If it IS bound, leave it blank.
 * 5. Deploy -> New deployment -> type "Web app".
 *       Description: backup receiver
 *       Execute as:  Me
 *       Who has access: Anyone
 *    Copy the resulting /exec URL. It MUST equal the Firebase secret
 *    SHEETS_WEBHOOK_URL.
 * 6. Re-deploy (New deployment) any time you edit this file.
 *
 * Tabs are created automatically on first write, with a bold header row.
 * Column A is always the row ID and is managed by this script.
 * Resending the same id is safe: "append" tabs skip it, "upsert" tabs update it.
 */

var CONTRACT_VERSION = 1;

// MUST match SHEETS_WEBHOOK_SECRET in Firebase.
var SECRET = 'PASTE_YOUR_SECRET_HERE';

// Leave blank if this script is bound to the spreadsheet. Otherwise paste the
// spreadsheet id (the part between /d/ and /edit in the Sheet URL).
var SPREADSHEET_ID = '';

// MUST stay identical to TABS in functions/backupContract.js.
var TABS = {
  Sales: {
    mode: 'append',
    columns: [
      'Date', 'Sale Ref', 'Source', 'Customer', 'Item', 'Variation',
      'Qty', 'Unit Price', 'Revenue', 'Cost', 'Payment Account', 'Processed By'
    ]
  },
  Purchases: {
    mode: 'append',
    columns: [
      'Date', 'Purchase Ref', 'Vendor', 'Item', 'Variation',
      'Qty', 'Unit Cost', 'Total Cost'
    ]
  },
  Reversals: {
    mode: 'append',
    columns: [
      'Date', 'Reversal Ref', 'Type', 'Original Ref', 'Item', 'Variation',
      'Qty', 'Amount'
    ]
  },
  Orders: {
    mode: 'upsert',
    columns: [
      'Date', 'Customer', 'Status', 'Total', 'Payment Status', 'Items Summary', 'Updated At'
    ]
  },
  Inventory: {
    mode: 'upsert',
    columns: [
      'Item', 'Variation', 'Qty In Stock', 'Price', 'Updated At'
    ]
  },
  Customers: {
    mode: 'upsert',
    columns: [
      'Name', 'Email', 'Phone', 'Signed Up', 'Updated At'
    ]
  },
  Vendors: {
    mode: 'upsert',
    columns: [
      'Name', 'Phone', 'Email', 'Updated At'
    ]
  },
  PaymentAccounts: {
    mode: 'upsert',
    columns: [
      'Name', 'Type', 'Status', 'Updated At'
    ]
  }
};

function doGet() {
  return json_({ ok: true, contract: CONTRACT_VERSION, tabs: Object.keys(TABS) });
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000);
  } catch (lockErr) {
    return json_({ ok: false, error: 'busy' });
  }

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return json_({ ok: false, error: 'bad_request' });
    }

    var body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return json_({ ok: false, error: 'bad_request' });
    }

    if (body.contract !== CONTRACT_VERSION) {
      return json_({ ok: false, error: 'contract_mismatch' });
    }
    if (body.secret !== SECRET) {
      return json_({ ok: false, error: 'unauthorized' });
    }

    var tab = TABS[body.tab];
    if (!tab) {
      return json_({ ok: false, error: 'unknown_tab' });
    }
    if (body.id === undefined || body.id === null || body.id === '') {
      return json_({ ok: false, error: 'bad_request' });
    }

    var record = body.record || {};
    var sheet = getSheet_(body.tab, tab.columns);

    var rowValues = [body.id];
    for (var i = 0; i < tab.columns.length; i++) {
      var value = record[tab.columns[i]];
      rowValues.push(value === undefined || value === null ? '' : value);
    }

    var existingRow = findRowById_(sheet, body.id);

    if (tab.mode === 'upsert') {
      if (existingRow > 0) {
        sheet.getRange(existingRow, 1, 1, rowValues.length).setValues([rowValues]);
      } else {
        sheet.appendRow(rowValues);
      }
    } else { // append (immutable history)
      if (existingRow > 0) {
        return json_({ ok: true, skipped: 'duplicate' });
      }
      sheet.appendRow(rowValues);
    }

    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: 'server_error', detail: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function getSpreadsheet_() {
  if (SPREADSHEET_ID) {
    return SpreadsheetApp.openById(SPREADSHEET_ID);
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getSheet_(name, columns) {
  var ss = getSpreadsheet_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }

  var header = ['ID'].concat(columns);
  var lastRow = sheet.getLastRow();
  var needsHeader = lastRow === 0;
  if (!needsHeader) {
    var existing = sheet.getRange(1, 1, 1, header.length).getValues()[0];
    for (var i = 0; i < header.length; i++) {
      if (existing[i] !== header[i]) {
        needsHeader = true;
        break;
      }
    }
  }
  if (needsHeader) {
    sheet.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');
  }
  return sheet;
}

function findRowById_(sheet, id) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    return -1;
  }
  var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0]) === String(id)) {
      return i + 2;
    }
  }
  return -1;
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
