// "How you stack up": a quick, rules-based grade of a job against Alido's pillars.
// Role fit = the work itself. Life fit = pay, schedule and team. Verdict = Apply / Worth a call / Skip.
// Tune the word lists and pay floors here.

const PILLARS = [
  ['Funnels and discovery', /\b(e-?commerce|checkout|cart|marketplace|search|discovery|onboarding|funnels?|pdp|product detail|subscription|landing pages?|acquisition|activation|retention|consumer|shopping|merchandising)\b/gi],
  ['Experimentation and CRO', /\b(a\/b|experiment\w*|split test\w*|cro|conversion|optimi[sz]\w*|metrics|analytics|data[- ](driven|informed)|hypothes\w+|growth|kpis?)\b/gi],
  ['Design systems and craft', /\b(design systems?|component librar\w*|components|figma|prototyp\w*|visual design|interaction design|ui craft|motion|accessibility|responsive)\b/gi],
];
const PAY_FLOOR = { remote: [105000, 115000, 130000], hybrid: [120000, 125000, 140000] }; // ok, good, great

const L = ['F', 'D', 'C', 'B', 'A'];
const letter = v => L[Math.max(0, Math.min(4, Math.round(v)))];

export function gradeJob(job) {
  const text = `${job.title || ''}\n${job.description || ''}`;
  const role = PILLARS.map(([name, re]) => {
    const hits = [...new Set([...text.matchAll(re)].map(m => m[0].toLowerCase()))];
    const v = hits.length >= 3 ? 4 : hits.length === 2 ? 3 : hits.length === 1 ? 2 : 1;
    return { name, v, grade: letter(v), note: hits.length ? hits.slice(0, 4).join(', ') : 'Not mentioned' };
  });

  // Level: you have 10+ years, so most asks are covered; very junior roles may underpay.
  const yrs = [...text.matchAll(/(\d{1,2})\+?\s*(?:or more\s*)?(?:years|yrs)/gi)].map(m => +m[1]).filter(n => n < 20);
  const need = yrs.length ? Math.min(...yrs) : null;
  const managing = /\b(manage|managing|mentor and manage|direct reports|people manager)\b/i.test(text);
  let lv = need == null ? 3 : need <= 2 ? 2 : 4;
  let lnote = need == null ? 'No years listed' : need <= 2 ? `${need}+ yrs asked, may be junior pay` : `${need}+ yrs asked, you're covered`;
  if (managing) { lv = Math.min(lv, 3); lnote += '; includes managing people'; }
  role.push({ name: 'Level fit', v: lv, grade: letter(lv), note: lnote });

  const life = [];
  const s = job.setup || {};
  const hybridish = s.type === 'Hybrid' || s.type === 'On-site';
  // Pay
  const p = job.pay?.picked;
  if (p) {
    const yearly = r => r.hourly ? r * 2080 : r;
    const lo = yearly(p.min), hi = yearly(p.max), [ok, good, great] = PAY_FLOOR[hybridish ? 'hybrid' : 'remote'];
    const v = lo >= great ? 4 : lo >= good || hi >= great ? 4 : hi >= good ? 3 : hi >= ok ? 2 : 1;
    life.push({ name: 'Pay', v, grade: letter(v), note: `${job.pay.summary} vs your ${hybridish ? 'hybrid' : 'remote'} floor of $${ok / 1000}K` });
  } else life.push({ name: 'Pay', v: null, grade: '?', note: 'Not listed, ask early' });
  // Schedule
  let sv = null, snote = s.summary || 'Not stated';
  if (s.type === 'Remote') sv = 4;
  else if (s.type === 'Hybrid') sv = s.days == null ? 3 : s.days <= 2 ? 4 : s.days === 3 ? 3 : 1;
  else if (s.type === 'On-site') sv = /new york|nyc|brooklyn|manhattan|long island/i.test(job.location || '') ? 1 : 0;
  if (s.type === 'Hybrid' && s.days == null) snote += ', confirm with recruiter';
  life.push({ name: 'Schedule', v: sv, grade: sv == null ? '?' : letter(sv), note: snote });
  // Team
  if (/\b(first|founding|only|sole|solo)\s+(product\s+)?designer\b/i.test(text)) life.push({ name: 'Team', v: 2, grade: 'C', note: 'Looks like the only designer' });
  else if (/\b(design team|team of designers|other designers|design org)\b/i.test(text)) life.push({ name: 'Team', v: 4, grade: 'A', note: 'Joins an existing design team' });

  const avg = xs => { const v = xs.map(x => x.v).filter(v => v != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const r = avg(role), l = avg(life);
  const all = l == null ? r : r * 0.6 + l * 0.4;
  const dealbreaker = life.some(x => x.name === 'Schedule' && x.v != null && x.v <= 1);
  const verdict = dealbreaker ? 'Skip' : all >= 3.2 ? 'Apply' : all >= 2.3 ? 'Worth a call' : 'Skip';
  const why = dealbreaker ? 'Office days are a dealbreaker'
    : verdict === 'Apply' ? 'Strong on the work and the life side'
    : verdict === 'Worth a call' ? (l != null && l < r ? 'Good work, check pay or schedule' : 'Life side works, partial match on the work')
    : 'Thin match on the work';
  return { verdict, why, overall: letter(all), roleGrade: letter(r), lifeGrade: l == null ? '?' : letter(l), role, life };
}
