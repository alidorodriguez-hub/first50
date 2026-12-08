// Grow your company list from any job links.
// Copy links from Remote Rocketship, UX Jobs, a newsletter, anywhere, into a text file, then:
//   node harvest.mjs links.txt            shows which companies are new
//   node harvest.mjs links.txt --write    adds them to companies.json
import fs from 'node:fs/promises';

const ROOT = new URL('.', import.meta.url).pathname;
const args = process.argv.slice(2);
const write = args.includes('--write');
const files = args.filter(a => !a.startsWith('--'));
const text = files.length ? (await Promise.all(files.map(f => fs.readFile(f, 'utf8')))).join('\n') : await new Promise(r => { let s = ''; process.stdin.on('data', d => s += d).on('end', () => r(s)); });

const RULES = [
  ['greenhouse', /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_app\?for=)?([\w-]+)/gi, m => m[1].toLowerCase()],
  ['lever', /jobs\.lever\.co\/([\w.-]+)/gi, m => m[1]],
  ['ashby', /jobs\.ashbyhq\.com\/([\w.%-]+)/gi, m => decodeURIComponent(m[1])],
  ['workday', /([\w-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([\w-]+)\/job/gi, m => `${m[1]}|${m[2]}|${m[3]}`],
  ['smartrecruiters', /jobs\.smartrecruiters\.com\/([\w-]+)\//gi, m => m[1]],
  ['workable', /apply\.workable\.com\/([\w-]+)\//gi, m => m[1]],
  ['rippling', /ats\.rippling\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([\w-]+)\/jobs/gi, m => m[1]],
  ['recruitee', /([\w-]+)\.recruitee\.com/gi, m => m[1]],
];
const UNSUPPORTED = /(jobvite\.com|oraclecloud\.com|avature\.net|pinpointhq\.com|applytojob\.com|polymer\.co|icims\.com|taleo\.net|successfactors)/i;
const SKIP = new Set(['embed', 'jobs', 'v1', 'www', 'api']);

const companies = JSON.parse(await fs.readFile(ROOT + 'companies.json', 'utf8'));
const added = {}, other = new Set(), customGh = new Set();
for (const [ats, re, fn] of RULES) {
  const have = new Set((companies[ats] || []).map(s => s.toLowerCase().split('|').slice(0, 3).join('|')));
  for (const m of text.matchAll(re)) {
    const v = fn(m);
    if (SKIP.has(v.toLowerCase()) || have.has(v.toLowerCase().split('|').slice(0, 3).join('|'))) continue;
    (added[ats] ||= new Set()).add(v);
  }
}
for (const m of text.matchAll(/https?:\/\/[^\s"'<>)]+/g)) {
  if (UNSUPPORTED.test(m[0])) other.add(new URL(m[0]).hostname);
  else if (/gh_jid=/.test(m[0]) && !/greenhouse\.io/.test(m[0])) customGh.add(new URL(m[0]).hostname);
}

const n = Object.values(added).reduce((a, s) => a + s.size, 0);
for (const [ats, set] of Object.entries(added)) console.log(`${ats}: ${[...set].join(', ')}`);
if (!n) console.log('No new companies in those links.');
if (customGh.size) console.log(`\nGreenhouse on a custom domain (find the board name on the company's careers page): ${[...customGh].join(', ')}`);
if (other.size) console.log(`\nJob systems First 50 doesn't read yet: ${[...other].join(', ')}`);
if (write && n) {
  for (const [ats, set] of Object.entries(added)) companies[ats] = [...(companies[ats] || []), ...set];
  await fs.writeFile(ROOT + 'companies.json', JSON.stringify(companies, null, 2) + '\n');
  console.log(`\nAdded ${n} to companies.json`);
} else if (n) console.log(`\nRun again with --write to add these ${n}.`);
