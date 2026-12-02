// Where the fee collection stands, and why the missing records are missing.
//
//   node scripts/fees-tools/gap-report.mjs          all states, one markdown table
//   node scripts/fees-tools/gap-report.mjs <STATE>  one state, with the raw reasons
//
// A record is answered when it is found, described or fee_free, or is a campus
// whose parent is answered. Every other record falls into one reason. Reasons
// split into two groups: those not worth chasing (the school does not publish
// fees online, has no website, or its site has no fee page after a full crawl)
// and those worth a follow-up (site unreachable, crawl stopped at the home page,
// fee page found but figures not read, only an old schedule published). A campus
// with no answer takes its parent school's reason.
import fs from 'node:fs';
import { loadLedger } from '../fees-common.mjs';

export const REASONS = [
  // [key, label, worth following up]
  ['not_published', 'School does not publish fees online (form, contact the school, concession policy only)', false],
  ['no_website', 'No website listed', false],
  ['no_fee_page', 'Full crawl found no fee page', false],
  ['nothing_to_collect', 'Only overseas, preschool or course fees', false],
  ['unreachable', 'Site unreachable, blocked or the listed address is wrong', true],
  ['home_only', 'Crawl reached only the home page', true],
  ['not_read', 'Fee page found but figures not read (image, script table, unclear columns)', true],
  ['old_schedule', 'Only a 2023 or older schedule published', true],
];

const NOT_PUBLISHED_NOTE = /concession|fee assistance|fees policy|fees and charges policy|CAPS scheme|contact|obtainable by|set by Catholic Schools/i;
const NOTHING_NOTE = /overseas|international|preschool|pre-kindergarten|higher-education|adult education course fees/i;
const WRONG_SITE_NOTE = /belongs to|redirects to an unrelated|Barker College's|current domain/i;
const OLD_NOTE = /\b20(1\d|2[0-3])\b/;
const HOME_NOTE = /Only the home page|Only two pages reachable/i;

export function classify(record, ledger, seen = new Set()) {
  if (!record) return 'no_fee_page';
  const { status, note = '' } = record;
  if (status === 'campus') {
    const parentId = String(record.parent_acara_sml_id ?? '');
    if (!parentId || seen.has(parentId) || !ledger[parentId]) return 'no_fee_page';
    seen.add(parentId);
    return classify(ledger[parentId], ledger, seen);
  }
  if (status === 'not_published') return 'not_published';
  if (status === 'no_website') return 'no_website';
  if (status === 'unreachable' || status === 'blocked') return 'unreachable';
  if (status === 'not_extracted' || status === 'fetched') return 'not_read';
  if (WRONG_SITE_NOTE.test(note)) return 'unreachable';
  if (HOME_NOTE.test(note)) return 'home_only';
  if (NOTHING_NOTE.test(note)) return 'nothing_to_collect';
  if (NOT_PUBLISHED_NOTE.test(note)) return 'not_published';
  if (OLD_NOTE.test(note)) return 'old_schedule';
  if (/No fee page|No fee schedule on|No fee page could be found/i.test(note)) return 'no_fee_page';
  return 'not_read';
}

const answered = r => r && ['found', 'fee_free', 'described'].includes(r.status);

function main() {
  const state = (process.argv[2] ?? '').toUpperCase();
  const ledger = loadLedger().schools;
  const schools = JSON.parse(fs.readFileSync('public/data/schools.canonical.json', 'utf8'));
  const rows = new Map();
  const raw = {};
  for (const s of schools.schools ?? schools) {
    if (s.sector === 'Government' || (state && s.state !== state)) continue;
    const row = rows.get(s.state) ?? { total: 0, answered: 0, reasons: Object.fromEntries(REASONS.map(([k]) => [k, 0])) };
    rows.set(s.state, row);
    row.total += 1;
    const r = ledger[s.acara_sml_id];
    if (answered(r) || (r?.status === 'campus' && answered(ledger[r.parent_acara_sml_id]))) { row.answered += 1; continue; }
    const reason = classify(r, ledger);
    row.reasons[reason] += 1;
    if (state) {
      const key = `${reason} | ${r?.status ?? 'never attempted'}: ${(r?.note ?? '').slice(0, 70)}`;
      raw[key] = (raw[key] ?? 0) + 1;
    }
  }
  const order = ['NSW', 'VIC', 'QLD', 'WA', 'SA', 'TAS', 'ACT', 'NT'].filter(s => rows.has(s));
  const sum = { total: 0, answered: 0, reasons: Object.fromEntries(REASONS.map(([k]) => [k, 0])) };
  for (const s of order) {
    const r = rows.get(s);
    sum.total += r.total;
    sum.answered += r.answered;
    for (const [k] of REASONS) sum.reasons[k] += r.reasons[k];
  }
  const stop = REASONS.filter(([, , f]) => !f).map(([k]) => k);
  const follow = REASONS.filter(([, , f]) => f).map(([k]) => k);
  const pct = (n, d) => `${((n / d) * 100).toFixed(1)}%`;
  const line = (name, r) => {
    const missing = r.total - r.answered;
    const s = stop.reduce((a, k) => a + r.reasons[k], 0);
    const f = follow.reduce((a, k) => a + r.reasons[k], 0);
    return `| ${name} | ${r.total} | ${r.answered} (${pct(r.answered, r.total)}) | ${missing} | ${s} | ${f} | ${[...stop, ...follow].map(k => r.reasons[k]).join(' | ')} |`;
  };
  console.log(`| State | Records | Answered | Missing | Not worth chasing | Worth following up | ${REASONS.map(([k]) => k).join(' | ')} |`);
  console.log(`|${' --- |'.repeat(6 + REASONS.length)}`);
  for (const s of order) console.log(line(s, rows.get(s)));
  if (order.length > 1) console.log(line('All', sum));
  console.log('');
  for (const [k, label, f] of REASONS) console.log(`${k}: ${label}${f ? ' [follow up]' : ''}`);
  if (state) {
    console.log('');
    for (const [k, v] of Object.entries(raw).sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(String(v).padStart(5), k);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
