// Pulls the facts out of a job description, whatever ATS it came from.
// Used by the checker (poll.mjs) and by the board for jobs you paste in yourself.

const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const n = s => WORDS[String(s).toLowerCase()] ?? +s;
const DAYS = [
  ['Mon', /\bmon(day)?s?\b/i], ['Tue', /\btues?(day)?s?\b/i], ['Wed', /\bwed(nesday)?s?\b/i],
  ['Thu', /\bthu(rs?)?(day)?s?\b/i], ['Fri', /\bfri(day)?s?\b/i],
];
const OFFICE = /\b(office|on-?site|in[- ]person|hybrid|studio|hq|headquarters)\b/i;

const sentences = t => String(t || '').split(/(?<=[.!?;\n])\s+/);

// Remote, Hybrid or On-site, plus how many days in office and which days.
export function extractSetup(text, location = '', atsType = '') {
  let days = null, fixed = [];
  for (const s of sentences(text)) {
    if (!fixed.length) {
      const hit = DAYS.filter(([, re]) => { const m = s.match(re); return m && !/^\W*(are |is )?(remote|from home|wfh|off)/i.test(s.slice(m.index + m[0].length, m.index + m[0].length + 20)); }).map(([d]) => d);
      const span = s.match(/\b(mon|tue|wed|thu|fri)\w*\s*(?:-|–|through|thru|to)\s*(mon|tue|wed|thu|fri)\w*/i);
      if (span) { const ks = DAYS.map(d => d[0].toLowerCase()); const a = ks.indexOf(span[1].toLowerCase()), b = ks.indexOf(span[2].toLowerCase());
        if (a >= 0 && b > a) for (let i = a; i <= b; i++) if (!hit.includes(DAYS[i][0])) hit.push(DAYS[i][0]);
        hit.sort((x, y) => ks.indexOf(x.toLowerCase()) - ks.indexOf(y.toLowerCase())); }
      if (hit.length && hit.length < 5 && /(office|on-?site|in[- ]person|anchor|required|mandatory|expected|\bhq\b)/i.test(s)) fixed = hit;
    }
    if (!OFFICE.test(s)) continue;
    if (days == null) {
      const m = s.match(/\b(\d|one|two|three|four|five)\s*(?:\(\d\)\s*)?(?:\+|or more)?\s*(?:days?|x)\b([^.]{0,30})/i);
      if (m && /week|wk|hybrid|office|on-?site|in[- ]person/i.test(s)) {
        const k = n(m[1]);
        if (k >= 1 && k <= 5) days = /^\s*(?:(?:a|per|each)\s+week\s+)?(remote|from home|wfh)/i.test(m[2]) ? 5 - k : k;
      }
    }
  }
  if (days == null && fixed.length) days = fixed.length;

  const ats = String(atsType).toLowerCase();
  let type = '', guessed = false;
  if (/hybrid/.test(ats)) type = 'Hybrid';
  else if (/onsite|on-site|office/.test(ats)) type = 'On-site';
  else if (/remote/.test(ats)) type = 'Remote';
  if (days != null) type = days >= 5 ? 'On-site' : 'Hybrid';
  if (!type) {
    if (/\bhybrid\b/i.test(location) || /\bhybrid\b/i.test(text)) type = 'Hybrid';
    else if (/\bremote\b/i.test(location) || /\b(fully remote|100% remote|remote[- ]first)\b/i.test(text)) type = 'Remote';
    else if (location) { type = 'On-site'; guessed = true; }
  }

  let summary = type;
  if (guessed) summary = 'Setup not stated, likely office-based';
  if (type === 'Hybrid') summary += days ? ` · ${days} day${days > 1 ? 's' : ''} in office` : ' · days not stated';
  if (fixed.length && type !== 'Remote') summary += ` (${fixed.join(', ')})`;
  return { type, days, fixedDays: fixed, summary, guessed };
}

// Salary ranges, with zone or city labels, and the one that applies to you.
const AMT = '\\$\\s?(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?\\s?[kK]?)';
const AMT2 = AMT.replace('\\$\\s?', '\\$?\\s?');
const RANGE = new RegExp(AMT + '\\s*(?:USD)?\\s*(?:-|–|—|to)\\s*(?:USD\\s*)?' + AMT2, 'g');
const LABEL = /(zone|tier|geo|region|band)\s*([0-9]+|[a-d]|one|two|three)\b|new york( city)?|\bnyc\b|san francisco|bay area|seattle|los angeles|boston|chicago|austin|denver|remote|all other (?:us |u\.s\. )?locations|other (?:us )?locations/gi;
const MINE = /new york|\bnyc\b|long island|melville|(zone|tier|geo|region)\s*(1|a|one)\b/i;

const val = s => { const k = /k/i.test(s); const v = parseFloat(s.replace(/[,\s$kK]/g, '')); return k ? v * 1000 : v; };
const money = v => v >= 10000 ? `$${Math.round(v / 1000)}K` : `$${Math.round(v).toLocaleString("en-US")}`;

export function extractPay(text, atsPay = '') {
  // older saves may still hold entities, and Greenhouse puts the dash between pay spans: "$60,000&mdash;$140,000"
  const src = `${atsPay}\n${text || ''}`.replace(/&mdash;|&#8212;/g, '—').replace(/&ndash;|&#8211;/g, '–').replace(/&nbsp;/g, ' ');
  const ranges = [];
  for (const m of src.matchAll(RANGE)) {
    let a = val(m[1]), b = val(m[2]);
    if (a < 1000 && b >= 1000) a *= 1000;
    const after = src.slice(m.index + m[0].length, m.index + m[0].length + 40);
    const hourly = b < 500 && /^\s*(usd\s*)?(\/|per|an?)\s*(hour|hr)/i.test(after);
    // pay in any period: per month x12, per week x52, per hour x2080
    const period = hourly ? 'hour' : /^\s*(usd\s*)?(\/|per|a)\s*(month|mo)\b/i.test(after) ? 'month' : /^\s*(usd\s*)?(\/|per|a)\s*(week|wk)\b/i.test(after) ? 'week' : 'year';
    if (period === 'year' && !(a >= 20000 && b >= a && b <= 1e6)) continue;
    const before = src.slice(Math.max(0, m.index - 90), m.index).split('\n').pop();
    const near = (after.match(/^\s*\(([^)]{2,40})\)/) || [])[1] || '';
    const labels = [...`${before} ${near}`.matchAll(LABEL)].map(x => x[0]);
    const label = labels.length ? labels[labels.length - 1].trim().replace(/\b\w/g, c => c.toUpperCase()) : '';
    if (ranges.some(r => r.min === a && r.max === b)) continue;
    ranges.push({ min: a, max: b, label, hourly, period, text: `${money(a)}–${money(b)}${{ hour: '/hr', month: '/month', week: '/week', year: '' }[period]}` });
  }
  if (!ranges.length) {   // a pay table: a "Low  High" header row, then rows like "Long Island/Melville  $90,400  $132,700"
    const lines = src.split('\n');
    const h = lines.findIndex(l => /\b(low|min(imum)?)\b[\s\S]*\b(high|max(imum)?)\b/i.test(l) && !/\$\d/.test(l));
    if (h >= 0) for (const l of lines.slice(h + 1, h + 40)) {
      const amts = [...l.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?\s?[kK]?)/g)].map(x => val(x[1]));
      if (amts.length < 2) { if (ranges.length && l.trim()) break; continue; }
      const [a, b] = amts;
      const hourly = b < 500;
      if (!hourly && !(a >= 20000 && b >= a && b <= 1e6)) continue;
      const label = l.slice(0, l.indexOf('$')).split(/\t|\s{2,}/)[0].replace(/["“”]/g, '').trim().slice(0, 40);
      if (!ranges.some(r => r.min === a && r.max === b && r.label === label))
        ranges.push({ min: a, max: b, label, hourly, text: `${money(a)}–${money(b)}${hourly ? '/hr' : ''}` });
    }
  }
  if (!ranges.length) {   // a single rate: "$65/hr", "$65 an hour", "$120,000 per year"
    const h = src.match(/\$\s?(\d{2,3}(?:\.\d{1,2})?)\s*(?:\/\s*|per\s+|an?\s+)(?:hour|hr)\b/i);
    const y = src.match(/\$\s?(\d{2,3}(?:,\d{3})|\d{2,3}\s?[kK])\s*(?:\/\s*|per\s+|a\s+)(?:year|yr|annum)\b/i);
    const mo = src.match(/\$\s?(\d{1,3}(?:,\d{3})*(?:\.\d{2})?)\s*(?:usd\s*)?(?:\/\s*|per\s+|a\s+)(month|mo|week|wk)\b/i);
    if (h) { const v = +h[1]; ranges.push({ min: v, max: v, label: '', hourly: true, period: 'hour', text: `$${v}/hr` }); }
    else if (mo) { const v = val(mo[1]), per = /^w/i.test(mo[2]) ? 'week' : 'month'; ranges.push({ min: v, max: v, label: '', hourly: false, period: per, text: `${money(v)}/${per}` }); }
    else if (y) { const v = val(y[1]); if (v >= 20000) ranges.push({ min: v, max: v, label: '', hourly: false, text: money(v) }); }
  }
  const MULT = { hour: 2080, month: 12, week: 52, year: 1 };
  for (const r of ranges) { const k = MULT[r.period || (r.hourly ? 'hour' : 'year')]; r.annualMin = Math.round(r.min * k); r.annualMax = Math.round(r.max * k); }
  const picked = ranges.find(r => MINE.test(r.label)) || ranges[0] || null;
  const summary = picked ? picked.text + (picked.label && ranges.length > 1 ? ` (${picked.label})` : '') : '';
  return { summary, ranges, picked };
}

// HTML job description to readable text with paragraphs and bullets kept.
export function htmlToText(html) {
  const dec = s => String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&mdash;/g, '—').replace(/&ndash;/g, '–')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&amp;/g, '&');
  return dec(dec(html)
    .replace(/<li[^>]*>/gi, '\n• ').replace(/<\/(p|div|h\d|ul|ol|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

// Where to apply: the application form when the ATS has one.
export function applyLink(ats, url) {
  if (!/^https:\/\//.test(url || '')) return '';
  if (ats === 'Lever') return url.replace(/\/?$/, '/apply');
  if (ats === 'Ashby') return url.replace(/\/?$/, '/application');
  return url;
}

// Remote roles that want Central, Mountain or Pacific hours (and don't mention Eastern).
export function westernHours(text) {
  const t = String(text || '');
  const west = /\b(PST|PDT|PT|Pacific(?: Standard)?(?: Time)?|CST|CDT|CT|Central(?: Standard)?(?: Time)?|MST|MDT|MT|Mountain(?: Standard)?(?: Time)?)\b/;
  const ctx = /(time ?zones?|hours|overlap|working|located|based|business hours|core hours)/i;
  const east = /\b(EST|EDT|ET|Eastern(?: Standard)?(?: Time)?|any (US )?time ?zone|all US time ?zones)\b/;
  for (const line of t.split(/(?<=[.!?\n])\s+/)) {
    const m = line.match(west);
    if (m && ctx.test(line) && !east.test(line)) return line.trim().slice(0, 140);
  }
  return '';
}

// Clearance: 'active' means the job needs one you already hold (a skip). 'obtain' means
// you'd need to be able to get one later, which is fine. '' means not mentioned.
export function clearance(text) {
  const lines = String(text || '').split(/(?<=[.!?\n])\s+/).filter(l => /\b(clearance|ts\/sci|top secret|secret level|polygraph|public trust)\b/i.test(l));
  if (!lines.length) return '';
  const obtain = /\b(obtain|eligib\w*|able to (get|be granted)|willing\w* to|sponsor\w*|apply for|be granted)\b/i;
  const active = /\b(active|current(ly)?|existing|hold|holds|holding|possess\w*|must have|already|in place|will not be considered)\b/i;
  for (const l of lines) if (active.test(l) && !obtain.test(l)) return 'active';
  return 'obtain';
}
