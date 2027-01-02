/**
 * Pinterest pin queue receiver for the local factory.
 *
 * Accepts two independent queues:
 *   payload.sheet = "make-queue"  (default; regular pins)
 *   payload.sheet = "ads-queue"   (advertising pins)
 *
 * Deploy as a Web App, execute as you, access: anyone with the link.
 * Keep SHARED_TOKEN private and use the same value in factory .env
 * as SHEET_WEBHOOK_TOKEN.
 */
const SHEET_NAME = 'make-queue';
const ADS_SHEET_NAME = 'ads-queue';
/** Alias for older drafts that still reference DEFAULT_SHEET_NAME */
const DEFAULT_SHEET_NAME = SHEET_NAME;
const SHARED_TOKEN = 'REPLACE_WITH_A_LONG_RANDOM_SECRET';
const HEADERS = [
  'filename', 'board', 'board_id', 'image_url', 'title', 'description',
  'link', 'status', 'post_at', 'pin_id', 'posted_at', 'notes'
];

function doPost(e) {
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    if (!SHARED_TOKEN || SHARED_TOKEN === 'REPLACE_WITH_A_LONG_RANDOM_SECRET') {
      return json_({ ok: false, error: 'Set SHARED_TOKEN in Apps Script before deploying.' });
    }
    if (String(payload.token || '') !== SHARED_TOKEN) {
      return json_({ ok: false, error: 'Invalid token.' });
    }
    if (!Array.isArray(payload.rows)) {
      return json_({ ok: false, error: 'Expected rows array.' });
    }

    // The regular queue remains the default. Only the exact ads-queue value
    // can route data to the advertising tab.
    const targetSheetName =
      String(payload.sheet || '').trim() === ADS_SHEET_NAME
        ? ADS_SHEET_NAME
        : SHEET_NAME;

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sheet = ss.getSheetByName(targetSheetName);
    if (!sheet) {
      return json_({
        ok: false,
        error: 'Sheet tab "' + targetSheetName + '" not found. Create this tab first.'
      });
    }

    ensureHeaders_(sheet);

    // Deduplicate by filename inside the target tab only.
    // The same filename can therefore exist once in each independent queue.
    const lastRow = sheet.getLastRow();
    const existing = new Set();

    if (lastRow >= 2) {
      sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues().forEach(function (r) {
        const filename = String(r[0] || '').trim().toLowerCase();
        if (filename) existing.add(filename);
      });
    }

    const seenInRequest = new Set();
    const rowsToAdd = [];
    let skipped = 0;

    payload.rows.forEach(function (source) {
      const filename = String(source && source.filename || '').trim();
      if (!filename) {
        skipped++;
        return;
      }

      const key = filename.toLowerCase();
      if (existing.has(key) || seenInRequest.has(key)) {
        skipped++;
        return;
      }

      seenInRequest.add(key);
      rowsToAdd.push(HEADERS.map(function (header) {
        if (header === 'status') return 'ready';
        return source[header] == null ? '' : String(source[header]);
      }));
    });

    if (rowsToAdd.length) {
      sheet.getRange(sheet.getLastRow() + 1, 1, rowsToAdd.length, HEADERS.length)
        .setValues(rowsToAdd);
    }

    return json_({
      ok: true,
      sheet: targetSheetName,
      added: rowsToAdd.length,
      skipped: skipped
    });

  } catch (err) {
    return json_({ ok: false, error: String(err && err.message || err) });
  }
}

function doGet() {
  return json_({
    ok: true,
    service: 'Pinterest queue receiver',
    sheets: [SHEET_NAME, ADS_SHEET_NAME]
  });
}

function ensureHeaders_(sheet) {
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]);
    return;
  }

  const current = sheet.getRange(1, 1, 1, HEADERS.length).getDisplayValues()[0];
  if (HEADERS.some(function (header, i) {
    return String(current[i] || '').trim() !== header;
  })) {
    throw new Error(
      'Header mismatch in "' + sheet.getName() + '" row 1. Expected: ' +
      HEADERS.join(', ')
    );
  }
}

function json_(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}


/**
 * Перемешивает только обычную очередь make-queue.
 * Рекламная вкладка ads-queue этой функцией не затрагивается.
 *
 * КАК МЕНЯТЬ ТЕМЫ И ПРОПОРЦИИ:
 * Отредактируйте только объект THEME_WEIGHTS ниже.
 * Числа — относительные веса, их сумма не обязана быть 100.
 */

const THEME_WEIGHTS = {
  'lunar-new-year': 4,
  'valentines-day': 3,
  'fairy-tales': 2,
  'winter': 1,
  'animal': 1,
  'rocket': 1
};

const QUEUE_SHEET_NAME = 'make-queue';
const STATUS_READY = 'ready';
const BOARD_HEADER = 'board';
const STATUS_HEADER = 'status';
const FILENAME_HEADER = 'filename';
const PIN_KIND_ORDER = ['single', 'collection', 'bundle'];

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Pinterest queue')
    .addItem('Перемешать ready в make-queue', 'shuffleReadyQueue')
    .addToUi();
}

function shuffleReadyQueue() {
  const ui = SpreadsheetApp.getUi();
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(QUEUE_SHEET_NAME);

  if (!sheet) {
    ui.alert('Не найден лист "' + QUEUE_SHEET_NAME + '". Проверьте название вкладки.');
    return;
  }

  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();

  if (lastRow < 2 || lastCol < 1) {
    ui.alert('В таблице пока нет строк очереди.');
    return;
  }

  const range = sheet.getRange(1, 1, lastRow, lastCol);
  const values = range.getValues();
  const headers = values[0].map(function (v) {
    return String(v).trim().toLowerCase();
  });

  const boardCol = headers.indexOf(BOARD_HEADER);
  const statusCol = headers.indexOf(STATUS_HEADER);
  const filenameCol = headers.indexOf(FILENAME_HEADER);

  if (boardCol === -1 || statusCol === -1) {
    ui.alert('Не найдены столбцы "board" и/или "status". Проверьте заголовки.');
    return;
  }
  if (filenameCol === -1) {
    ui.alert('Не найден столбец "filename". Проверьте заголовки.');
    return;
  }

  const readyRowIndexes = [];
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][statusCol]).trim().toLowerCase() === STATUS_READY) {
      readyRowIndexes.push(i);
    }
  }

  if (readyRowIndexes.length < 2) {
    ui.alert('Найдено ready-строк: ' + readyRowIndexes.length + '. Перемешивать нечего.');
    return;
  }

  const weights = {};
  Object.keys(THEME_WEIGHTS).forEach(function (key) {
    const weight = Number(THEME_WEIGHTS[key]);
    if (weight > 0) weights[normalizeTheme(key)] = weight;
  });

  if (Object.keys(weights).length === 0) {
    ui.alert('В THEME_WEIGHTS должны быть темы с положительными весами.');
    return;
  }

  const pools = {};
  Object.keys(weights).forEach(function (theme) {
    pools[theme] = [];
  });

  const unconfiguredRows = [];

  readyRowIndexes.forEach(function (rowIndex) {
    const theme = normalizeTheme(values[rowIndex][boardCol]);
    if (Object.prototype.hasOwnProperty.call(pools, theme)) {
      pools[theme].push(values[rowIndex].slice());
    } else {
      unconfiguredRows.push(values[rowIndex].slice());
    }
  });

  Object.keys(pools).forEach(function (theme) {
    pools[theme] = interleavePinKinds(pools[theme], filenameCol);
    shuffleArray(pools[theme]);
  });

  const unconfiguredMixed = interleavePinKinds(unconfiguredRows, filenameCol);
  unconfiguredRows.length = 0;
  unconfiguredRows.push.apply(unconfiguredRows, unconfiguredMixed);
  shuffleArray(unconfiguredRows);

  const orderedRows = weightedInterleave(pools, weights).concat(unconfiguredRows);

  // Rewrite only rows that were already "ready". All other statuses remain in place.
  readyRowIndexes.forEach(function (rowIndex, i) {
    sheet.getRange(rowIndex + 1, 1, 1, lastCol).setValues([orderedRows[i]]);
  });

  SpreadsheetApp.flush();

  const configuredCount = orderedRows.length - unconfiguredRows.length;
  ui.alert(
    'Готово. Перемешано строк ready: ' + readyRowIndexes.length + '.\n' +
    'По настроенным темам: ' + configuredCount + '.\n' +
    'Темы без настройки добавлены в конец: ' + unconfiguredRows.length + '.\n\n' +
    'Строки с другими статусами не перемещались.'
  );
}

function pinKindFromFilename(filename) {
  const base = String(filename == null ? '' : filename).trim().toLowerCase();
  if (/-bundle-\d+\.png$/.test(base)) return 'bundle';
  if (/-collection-\d+\.png$/.test(base)) return 'collection';
  return 'single';
}

/** Within one theme: rotate single → collection → bundle. */
function interleavePinKinds(rows, filenameCol) {
  if (!rows || rows.length < 2) return rows ? rows.slice() : [];

  const col = filenameCol == null ? 0 : filenameCol;
  const buckets = {};
  PIN_KIND_ORDER.forEach(function (kind) {
    buckets[kind] = [];
  });

  rows.forEach(function (row) {
    const kind = pinKindFromFilename(row[col]);
    if (!buckets[kind]) buckets[kind] = [];
    buckets[kind].push(row);
  });

  const order = PIN_KIND_ORDER.filter(function (kind) {
    return buckets[kind] && buckets[kind].length;
  });

  const out = [];
  while (order.some(function (kind) { return buckets[kind].length; })) {
    order.forEach(function (kind) {
      if (buckets[kind].length) out.push(buckets[kind].shift());
    });
  }
  return out;
}

function weightedInterleave(pools, weights) {
  const remaining = {};
  Object.keys(pools).forEach(function (theme) {
    remaining[theme] = pools[theme].slice();
  });

  const result = [];
  while (true) {
    const active = Object.keys(remaining).filter(function (theme) {
      return remaining[theme].length > 0;
    });
    if (active.length === 0) break;

    const totalWeight = active.reduce(function (sum, theme) {
      return sum + weights[theme];
    }, 0);

    let pick = Math.random() * totalWeight;
    let selected = active[active.length - 1];

    for (const theme of active) {
      pick -= weights[theme];
      if (pick < 0) {
        selected = theme;
        break;
      }
    }

    result.push(remaining[selected].pop());
  }
  return result;
}

function normalizeTheme(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/_/g, '-')
    .replace(/\s+/g, '-');
}

function shuffleArray(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}