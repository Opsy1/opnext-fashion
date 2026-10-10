// Verifies that every row builder produces records whose keys exactly match the
// declared columns for its tab in backupContract.js. Run: npm run check-backup

const contract = require('./backupContract');

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

const rows = contract.buildSampleRows();
const coveredTabs = new Set();

for (const row of rows) {
  const tab = contract.TABS[row.tab];
  if (!tab) {
    fail(`FAIL  unknown tab "${row.tab}" (row ${row.id})`);
    continue;
  }
  coveredTabs.add(row.tab);

  const expected = tab.columns;
  const actual = Object.keys(row.record);
  const missing = expected.filter((key) => !actual.includes(key));
  const extra = actual.filter((key) => !expected.includes(key));
  const orderOk = actual.length === expected.length
    && actual.every((key, index) => key === expected[index]);

  if (missing.length || extra.length || !orderOk) {
    fail(`FAIL  ${row.tab} (${row.id})`);
    console.error(`      expected: ${expected.join(', ')}`);
    console.error(`      actual:   ${actual.join(', ')}`);
    if (missing.length) console.error(`      missing:  ${missing.join(', ')}`);
    if (extra.length) console.error(`      extra:    ${extra.join(', ')}`);
    if (!missing.length && !extra.length && !orderOk) console.error('      column order differs');
  } else {
    console.log(`ok    ${row.tab} (${row.id}) -> ${expected.length} columns`);
  }
}

for (const name of contract.tabNames()) {
  if (!coveredTabs.has(name)) fail(`FAIL  no sample row built for tab "${name}"`);
}

const modesLiteral = `{ ${Object.entries(contract.tabModes())
  .map(([name, mode]) => `${name}: '${mode}'`)
  .join(', ')} }`;
console.log(`\nTABS = ${modesLiteral}`);

if (process.exitCode) {
  console.error('\ncheck-backup FAILED');
} else {
  console.log('\ncheck-backup passed: all tabs match backupContract.js');
}
