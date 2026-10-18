const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');
const vm = require('node:vm');

// Execute only the read-only event-list functions; never load credentials or call GAS.
const source = readFileSync(join(__dirname, '../gas/supporter-registration.gs'), 'utf8');
const listingSource = source.slice(source.indexOf('function getEventArchiveAt_('), source.indexOf('function getAllEvents()'));

function environment(now) {
  const context = vm.createContext({
    fixedNow: Date.parse(now),
    Utilities: {
      formatDate(value, zone, pattern) {
        assert.equal(zone, 'Asia/Tokyo');
        assert.equal(pattern, 'yyyy-MM-dd');
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
        }).formatToParts(value);
        const field = type => parts.find(p => p.type === type).value;
        return `${field('year')}-${field('month')}-${field('day')}`;
      }
    }
  });
  vm.runInContext(`
    const NativeDate = Date;
    Date = class extends NativeDate {
      constructor(...args) { super(...(args.length ? args : [fixedNow])); }
    };
    const SPREADSHEET_ID = 'fixture', SHEET_EVENTS = 'events';
    let rows = [[]];
    const SpreadsheetApp = { openById: () => ({ getSheetByName: () => ({
      getDataRange: () => ({ getValues: () => rows })
    }) }) };
    function formatDate(value) { return value instanceof Date ? Utilities.formatDate(value, 'Asia/Tokyo', 'yyyy-MM-dd') : value; }
    function formatTime(value) { return value || ''; }
    function setEvent(day, status = 'published', asSheetDate = false) {
      const row = Array(25).fill('');
      row[0] = 'event'; row[1] = 'Test';
      row[3] = asSheetDate ? new Date(day + 'T00:00:00+09:00') : day;
      row[10] = 30; row[11] = 3; row[18] = status;
      rows = [[], row];
    }
  ` + listingSource, context);
  return context;
}

if (!process.env.EVENT_ARCHIVE_WORKER) {
  for (const zone of ['UTC', 'Asia/Tokyo', 'America/Los_Angeles', 'Pacific/Kiritimati']) {
    test(`JST classification is independent of runtime/device timezone: ${zone}`, () => {
      const result = spawnSync(process.execPath, ['--test', __filename], {
        env: { ...process.env, TZ: zone, EVENT_ARCHIVE_WORKER: '1' }, encoding: 'utf8'
      });
      assert.equal(result.status, 0, result.stdout + result.stderr);
    });
  }
} else {
  const cases = [
    ['ordinary date', '2026-10-18', '2026-10-20T00:00:00+09:00'],
    ['month end', '2026-10-31', '2026-11-02T00:00:00+09:00'],
    ['year end', '2026-12-31', '2027-01-02T00:00:00+09:00'],
    ['non-leap February', '2027-02-28', '2027-03-02T00:00:00+09:00'],
    ['leap February', '2028-02-28', '2028-03-01T00:00:00+09:00'],
    ['leap day', '2028-02-29', '2028-03-02T00:00:00+09:00']
  ];
  for (const [label, day, boundary] of cases) {
    test(`${label}: event day, next day, final millisecond, archive boundary`, () => {
      for (const offset of [-172800000, -86400000, -1000, -1, 0, 1]) {
        const now = new Date(Date.parse(boundary) + offset).toISOString();
        for (const asSheetDate of [false, true]) {
          const context = environment(now);
          vm.runInContext(`setEvent('${day}', 'published', ${asSheetDate})`, context);
          const before = vm.runInContext('JSON.stringify(rows)', context);
          const publicEvents = vm.runInContext('getPublicEvents()', context);
          const pastEvents = vm.runInContext('getPastEvents()', context);
          assert.equal(publicEvents.length, offset < 0 ? 1 : 0);
          assert.equal(pastEvents.length, offset < 0 ? 0 : 1);
          assert.equal(publicEvents.length + pastEvents.length, 1, 'No duplicates or missing events');
          assert.equal(vm.runInContext('JSON.stringify(rows)', context), before, 'Source data is unchanged');
        }
      }
    });
  }
  test('Existing publication status rules remain intact', () => {
    for (const status of ['open', 'full', 'published', 'inquiry', 'draft', 'closed', '']) {
      for (const now of ['2026-10-19T23:59:59+09:00', '2026-10-20T00:00:00+09:00']) {
        const context = environment(now);
        vm.runInContext(`setEvent('2026-10-18', '${status}')`, context);
        const archived = now.includes('20T');
        assert.equal(vm.runInContext('getPublicEvents().length', context),
          !archived && ['open', 'full', 'published', 'inquiry'].includes(status) ? 1 : 0);
        assert.equal(vm.runInContext('getPastEvents().length', context),
          archived && status !== '' && status !== 'draft' ? 1 : 0);
      }
    }
  });
  test('Blank, invalid and impossible dates appear in neither list', () => {
    const context = environment('2026-10-20T00:00:00+09:00');
    for (const value of ['', null, 'invalid', '2026-02-29', '2026-13-01']) {
      vm.runInContext(`setEvent(${JSON.stringify(value)})`, context);
      assert.equal(vm.runInContext('getPublicEvents().length + getPastEvents().length', context), 0);
    }
    assert.equal(vm.runInContext('Number.isNaN(getEventArchiveAt_(new Date(NaN)))', context), true);
  });
  test('Unpadded sheet text dates and explicit JST conversion', () => {
    const context = environment('2026-11-05T00:00:00+09:00');
    assert.equal(vm.runInContext("getEventArchiveAt_('2026/11/3')", context), Date.parse('2026-11-05T00:00:00+09:00'));
    assert.equal(vm.runInContext("getEventArchiveAt_(new Date('2026-11-02T15:00:00Z'))", context), Date.parse('2026-11-05T00:00:00+09:00'));
  });
}
