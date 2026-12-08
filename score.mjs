// Scoring rules for First 50. Edit the word lists here to tune what gets through.
import { westernHours, clearance } from './docs/extract.js';

// Never show: crypto and similar.
const CRYPTO = /\b(crypto\w*|blockchain|web3|defi|nfts?|stablecoins?|on-?chain|bitcoin|ethereum|solana|digital assets?)\b/i;

// Titles that are never a fit, whatever else they say.
const NOPE_TITLE = /\b(junior|jr\.?|entry[- ]level|associate designer|apprentice|part[- ]time|freelance|intern(ship)?|industrial|interior|fashion|apparel|textile|packaging|print|motion|game|level|sound|instructional|hardware|mechanical|architect|engineer|researcher|content designer|service designer)\b/i;

// Too far up the ladder for either track.
const TOO_HIGH = /\b(staff|principal|head|director|manager|vp|vice president)\b/i;
const SENIOR = /\b(senior|sr\.?)\b/i;
const LEAD = /\blead\b/i;

const PRODUCT_TITLE = /\bproduct designer\b/i;
const UX_TITLE = /\b(ux|ui\/ux|ux\/ui|user experience|interaction)\s+designer\b/i;
const DIGITAL_TITLE = /\b(digital|web|website|e-?commerce|ecomm|visual|growth|marketing|creative|ui|brand|conversion|lifecycle)\s+designer\b/i;
const PLAIN_TITLE = /^\s*((senior|sr\.?)\s+)?designer\b/i;

// Bonus keywords found in the description.
const BONUS = [
  [/\b(e-?commerce|ecomm|dtc|direct[- ]to[- ]consumer|retail|shopify|checkout|merchandising)\b/i, 10, 'E-commerce'],
  [/\b(conversion|cro|funnel|a\/b|experimentation|growth)\b/i, 8, 'Growth / CRO'],
  [/\b(design systems?|component librar\w*)\b/i, 4, 'Design systems'],
  [/\b(prototyp\w*)\b/i, 3, 'Prototyping'],
  [/\b(consumer|marketplace)\b/i, 3, 'Consumer'],
];

const NY = /new york|nyc|brooklyn|manhattan|queens|long island|jersey city|hoboken|\bny\b/i;
const NON_US = /\b(uk|united kingdom|london|europe|emea|germany|berlin|canada|toronto|vancouver|india|bangalore|latam|brazil|apac|australia|poland|spain|portugal|ireland|dublin|mexico|argentina|amsterdam|paris|singapore|tokyo)\b/i;
const US = /\b(us|usa|u\.s\.|united states|americas|north america)\b/i;

export function track(title) {
  if (NOPE_TITLE.test(title) || TOO_HIGH.test(title)) return null;
  const senior = SENIOR.test(title) || LEAD.test(title);
  if (PRODUCT_TITLE.test(title)) return senior ? null : 'product';   // "Senior" is fine unless it's next to "Product"
  if (UX_TITLE.test(title)) return senior ? 'stretch' : 'product';
  if (DIGITAL_TITLE.test(title) || PLAIN_TITLE.test(title)) return 'digital';
  return null;
}

export function scoreJob(job) {
  const all = `${job.title}\n${job.location}\n${job.text}`;
  if (CRYPTO.test(all)) return null;
  const t = track(job.title);
  if (!t) return null;

  let score = { product: 50, digital: 45, stretch: 35 }[t];
  const reasons = [];
  const loc = job.location || '';
  const setup = job.setup || {};
  const remote = setup.type === 'Remote' || (!setup.type && job.remote);

  if (remote && NON_US.test(loc) && !US.test(loc)) { score -= 40; reasons.push('Remote outside US'); }
  else if (remote) { score += 20; reasons.push('Remote'); }
  else if (NY.test(loc)) { score += 12; reasons.push('NYC area'); }
  else if (loc) { score -= 35; reasons.push('Onsite elsewhere'); }

  if (setup.days >= 4) { score -= 20; reasons.push(`${setup.days} days in office`); }
  else if (setup.days && setup.days <= 2) score += 5;

  for (const [re, pts, label] of BONUS) if (re.test(job.text)) { score += pts; reasons.push(label); }

  // Pay well under your floors sinks the job (remote $105K, hybrid $120K; hourly counted as full-time yearly).
  const p = job.payInfo?.picked;
  if (p) {
    const top = p.hourly ? p.max * 2080 : p.max;
    if (top < 90000) { score -= 30; reasons.push('Pay under your floor'); }
  }
  if (clearance(job.text) === 'active') return null;   // needs a clearance you don't hold
  if (setup.type !== 'On-site' && westernHours(job.text)) { score -= 70; reasons.push('Central or Pacific hours'); }
  if (/\bpart[- ]time\b/i.test(job.title + ' ' + (job.text || '').slice(0, 400))) { score -= 25; reasons.push('Part-time'); }

  const yrs = [...job.text.matchAll(/(\d{1,2})\+?\s*(?:or more\s*)?years/gi)].map(m => +m[1]).filter(n => n < 20);
  if (yrs.length) {
    const need = Math.min(...yrs);
    reasons.push(`${need}+ yrs`);
    if (t === 'digital' && need <= 2) score -= 10;
  }

  return { track: t, score: Math.max(0, Math.min(100, score)), reasons };
}
