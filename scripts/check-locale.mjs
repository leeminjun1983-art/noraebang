// usage: node check-locale.mjs <code> [...codes]  — run from the repository root.
import { readFileSync } from 'node:fs';
const en = JSON.parse(readFileSync('packages/i18n/locales/en.json', 'utf8'));
const keys = Object.keys(en);
const holders = (text) => [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]).sort().join(',');
let failed = false;
for (const code of process.argv.slice(2)) {
  const problems = [];
  let data;
  try {
    data = JSON.parse(readFileSync(`packages/i18n/locales/${code}.json`, 'utf8'));
  } catch (error) {
    console.log(`${code}: cannot be read as JSON — ${error.message}`);
    failed = true;
    continue;
  }
  const own = Object.keys(data);
  for (const key of keys) {
    if (!(key in data)) { problems.push(`missing: ${key}`); continue; }
    if (typeof data[key] !== 'string' || data[key].trim() === '') problems.push(`empty: ${key}`);
    else if (holders(en[key]) !== holders(data[key])) problems.push(`placeholders differ: ${key} (expected {${holders(en[key])}})`);
  }
  for (const key of own) if (!(key in en)) problems.push(`extra: ${key}`);
  if (own.join('|') !== keys.join('|') && problems.length === 0) problems.push('keys are not in the same order as en.json');
  const same = keys.filter((key) => data[key] === en[key] && /[a-z]{4,}/i.test(en[key]) && !/^[\s\d{}×:·%A-Z.-]*$/.test(en[key]));
  console.log(`${code}: ${problems.length === 0 ? 'OK' : `${problems.length} problem(s)`} — ${own.length}/${keys.length} keys, ${same.length} values identical to English`);
  problems.slice(0, 40).forEach((p) => console.log('  ' + p));
  if (same.length > 0) console.log('  identical to English (check these are really meant to be): ' + same.slice(0, 30).join(', '));
  if (problems.length) failed = true;
}
process.exit(failed ? 1 : 0);
