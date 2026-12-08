// First 50 checker: reads public company job boards, keeps its own "first seen" time,
// flags reposts, scores each job, writes docs/data/jobs.json and pings your phone via ntfy.
// Run: node poll.mjs   (Node 20+, no installs needed)
//
// Sources: Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Rippling, Recruitee,
// plus free feeds from Himalayas (API) and We Work Remotely (RSS), checked hourly,
// plus Remote Rocketship's API if you set REMOTE_ROCKETSHIP_KEY (needs their paid plan).
import fs from 'node:fs/promises';
import { scoreJob, track } from './score.mjs';
import { extractSetup, extractPay, htmlToText, applyLink } from './docs/extract.js';

const ROOT = new URL('.', import.meta.url).pathname;
const SEEN = ROOT + 'data/seen.json';
const SIGS = ROOT + 'data/sigs.json';
const STATE = ROOT + 'data/state.json';
const OUT = ROOT + 'docs/data/jobs.json';
const MIN_SCORE = 40;      // below this a job never reaches your feed
const ALERT_SCORE = 60;    // at or above this you get a phone alert
const KEEP_DAYS = 21;      // how long a match stays in the feed
const REPOST_DAYS = 60;    // same company + title + location within this window = repost
const MAX_DETAILS = 80;    // full descriptions fetched per run for boards that list titles only

const readJSON = async (p, d) => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return d; } };
const companies = await readJSON(ROOT + 'companies.json', {});
const blocked = new Set((companies.blocked || []).map(s => s.toLowerCase()));
const seen = await readJSON(SEEN, {});
const sigs = await readJSON(SIGS, {});
const state = await readJSON(STATE, {});
const prev = await readJSON(OUT, { jobs: [] });
const firstRun = Object.keys(seen).length === 0;
const now = new Date();
const runId = now.toISOString();

const strip = htmlToText;
const nice = slug => slug.replace(/[-_]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const UA = { 'User-Agent': 'first50-job-radar (personal use)', Accept: 'application/json' };

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Retries "too many requests" (429) and "busy" (503) up to 3 times, waiting longer each time.
async function req(url, opt = {}) {
  for (let tryN = 0; ; tryN++) {
    const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(20000) });
    if ((r.status === 429 || r.status === 503) && tryN < 3) {
      const wait = Math.min(30, +r.headers?.get?.('retry-after') || 0) * 1000 || 4000 * 2 ** tryN;
      await sleep(wait); continue;
    }
    if (!r.ok) throw new Error(`${r.status}`);
    return r;
  }
}
async function get(url) { return (await req(url, { headers: UA })).json(); }
async function getText(url) { return (await req(url, { headers: { ...UA, Accept: 'text/html' } })).text(); }
// Reads the JobPosting data most careers pages embed for Google (JSON-LD).
function jobPostingLD(html) {
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { const d = JSON.parse(m[1]); const list = [d, ...(d['@graph'] || [])].flat(); const j = list.find(x => x && x['@type'] === 'JobPosting'); if (j) return j; } catch {}
  }
  return null;
}
async function post(url, body, headers = {}) {
  return (await req(url, { method: 'POST', headers: { ...UA, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })).json();
}
// "Posted 3 Days Ago" / "Posted Today" / "Posted 30+ Days Ago" to a date
const fromAgo = s => { const d = new Date(now); const m = String(s || '').match(/(\d+)\+?\s*day/i); if (m) d.setDate(d.getDate() - +m[1]); else if (/yesterday/i.test(s)) d.setDate(d.getDate() - 1); return d.toISOString(); };

const FETCHERS = {
  async greenhouse(slug) {
    const d = await get(`https://boards-api.greenhouse.io/v1/boards/${slug}/jobs?content=true`);
    return d.jobs.map(j => ({
      key: `gh:${slug}:${j.id}`, ats: 'Greenhouse', company: j.company_name || nice(slug),
      title: j.title, location: j.location?.name || '', url: j.absolute_url,
      postedAt: j.first_published || j.updated_at, text: strip(j.content),
    }));
  },
  async lever(slug) {
    const d = await get(`https://api.lever.co/v0/postings/${slug}?mode=json`);
    return d.map(j => ({
      key: `lv:${slug}:${j.id}`, ats: 'Lever', company: nice(slug),
      title: j.text, location: (j.categories?.allLocations || [j.categories?.location]).filter(Boolean).join(' / '),
      workplace: j.workplaceType || '', url: j.hostedUrl,
      postedAt: j.createdAt ? new Date(j.createdAt).toISOString() : null,
      text: [j.descriptionPlain, ...(j.lists || []).map(l => `${l.text}\n${strip(l.content)}`), j.additionalPlain].filter(Boolean).join('\n\n'),
      pay: j.salaryRange ? `$${j.salaryRange.min} - $${j.salaryRange.max}` : '',
    }));
  },
  async ashby(slug) {
    const d = await get(`https://api.ashbyhq.com/posting-api/job-board/${slug}?includeCompensation=true`);
    return (d.jobs || []).filter(j => j.isListed !== false).map(j => ({
      key: `ab:${slug}:${j.id}`, ats: 'Ashby', company: nice(slug),
      title: j.title, location: [j.location, ...(j.secondaryLocations || []).map(s => s.location)].filter(Boolean).join(' / '),
      workplace: j.workplaceType || (j.isRemote ? 'remote' : ''), url: j.jobUrl,
      postedAt: j.publishedAt, text: j.descriptionHtml ? strip(j.descriptionHtml) : (j.descriptionPlain || ''),
      pay: j.compensation?.compensationTierSummary || '',
    }));
  },
  // Entry format in companies.json: "tenant|wd5|Site_Name" or "tenant|wd5|Site_Name|Display Name"
  async workday(entry) {
    const [tenant, wd, site, label] = entry.split('|');
    const base = `https://${tenant}.${wd}.myworkdayjobs.com`;
    const out = [];
    for (let offset = 0; offset < 60; offset += 20) {
      if (offset) await sleep(1200);
      const d = await post(`${base}/wday/cxs/${tenant}/${site}/jobs`, { appliedFacets: {}, limit: 20, offset, searchText: 'designer' });
      for (const j of d.jobPostings || []) {
        out.push({
          key: `wd:${tenant}:${(j.bulletFields || [])[0] || j.externalPath}`, ats: 'Workday', company: label || nice(tenant),
          title: j.title, location: j.locationsText || '', url: `${base}/en-US/${site}${j.externalPath}`,
          postedAt: fromAgo(j.postedOn), text: '',
          detail: async () => {
            await sleep(800);
            const x = (await get(`${base}/wday/cxs/${tenant}/${site}${j.externalPath}`)).jobPostingInfo || {};
            return { text: strip(x.jobDescription), location: [x.location, ...(x.additionalLocations || [])].filter(Boolean).join(' / ') || j.locationsText, workplace: x.remoteType || '' };
          },
        });
      }
      if (!d.jobPostings || d.jobPostings.length < 20) break;
    }
    return out;
  },
  async smartrecruiters(id) {
    const d = await get(`https://api.smartrecruiters.com/v1/companies/${id}/postings?q=designer&limit=100`);
    return (d.content || []).map(j => {
      const l = j.location || {};
      return {
        key: `sr:${id}:${j.id}`, ats: 'SmartRecruiters', company: j.company?.name || nice(id),
        title: j.name, location: [l.city, l.region, l.country?.toUpperCase()].filter(Boolean).join(', ') + (l.remote ? ' (Remote)' : ''),
        workplace: l.remote ? 'remote' : l.hybrid ? 'hybrid' : '', url: `https://jobs.smartrecruiters.com/${id}/${j.id}`,
        postedAt: j.releasedDate, text: '',
        detail: async () => {
          const s = (await get(`https://api.smartrecruiters.com/v1/companies/${id}/postings/${j.id}`)).jobAd?.sections || {};
          return { text: ['companyDescription', 'jobDescription', 'qualifications', 'additionalInformation'].map(k => strip(s[k]?.text)).filter(Boolean).join('\n\n') };
        },
      };
    });
  },
  async workable(slug) {
    const d = await post(`https://apply.workable.com/api/v3/accounts/${slug}/jobs`, { query: 'designer', location: [], department: [], worktype: [], remote: [] });
    return (d.results || []).map(j => {
      const l = j.location || {};
      return {
        key: `wk:${slug}:${j.shortcode}`, ats: 'Workable', company: nice(slug),
        title: j.title, location: [l.city, l.region, l.country].filter(Boolean).join(', ') + (j.remote ? ' (Remote)' : ''),
        workplace: j.workplace || (j.remote ? 'remote' : ''), url: `https://apply.workable.com/${slug}/j/${j.shortcode}/`,
        postedAt: j.published, text: '',
        detail: async () => {
          const x = await get(`https://apply.workable.com/api/v2/accounts/${slug}/jobs/${j.shortcode}`);
          return { text: [x.description, x.requirements, x.benefits].map(strip).filter(Boolean).join('\n\n') };
        },
      };
    });
  },
  // Rippling's board list has titles and locations only; descriptions come from each job.
  async rippling(slug) {
    let rows;
    try { rows = await get(`https://api.rippling.com/platform/api/ats/v1/board/${slug}/jobs`); }
    catch { rows = await get(`https://ats.rippling.com/api/v2/board/${slug}/jobs`); }
    const byId = new Map();
    for (const r of Array.isArray(rows) ? rows : rows.items || rows.jobs || []) {   // one row per job per location
      const id = r.uuid || r.id; if (!id) continue;
      const loc = r.workLocation?.label || r.workLocation?.name || r.location || '';
      if (byId.has(id)) { const j = byId.get(id); if (loc && !j.location.includes(loc)) j.location += ` / ${loc}`; continue; }
      const url = r.url || `https://ats.rippling.com/${slug}/jobs/${id}`;
      byId.set(id, {
        key: `rp:${slug}:${id}`, ats: 'Rippling', company: nice(slug), title: r.name || r.title, location: loc, url, text: '',
        detail: async () => {
          for (const api of [`https://ats.rippling.com/api/v2/board/${slug}/jobs/${id}`, `https://api.rippling.com/platform/api/ats/v1/board/${slug}/jobs/${id}`]) try {
            const x = await get(api);
            const desc = typeof x.description === 'object' ? Object.values(x.description).join('\n') : x.description;
            const pay = x.payRangeDetails?.[0] ? `$${x.payRangeDetails[0].rangeStart} - $${x.payRangeDetails[0].rangeEnd}` : '';
            if (desc) return { text: strip(desc), pay, postedAt: x.createdOn || x.created_at || undefined, workplace: x.workplaceType || '' };
          } catch {}
          const ld = jobPostingLD(await getText(url)) || {};   // fallback: the public job page
          return { text: strip(ld.description), postedAt: ld.datePosted || undefined, workplace: ld.jobLocationType === 'TELECOMMUTE' ? 'remote' : '' };
        },
      });
    }
    return [...byId.values()];
  },
  async recruitee(slug) {
    const d = await get(`https://${slug}.recruitee.com/api/offers/`);
    return (d.offers || []).map(j => ({
      key: `rc:${slug}:${j.id}`, ats: 'Recruitee', company: j.company_name || nice(slug),
      title: j.title, location: [j.city, j.state_code || j.state_name, j.country_code].filter(Boolean).join(', ') || j.location || '',
      workplace: j.remote ? 'remote' : j.hybrid ? 'hybrid' : '', url: j.careers_url || `https://${slug}.recruitee.com/o/${j.slug}`,
      postedAt: j.published_at || j.created_at, text: [j.description, j.requirements].map(strip).filter(Boolean).join('\n\n'),
      pay: j.salary?.min ? `$${j.salary.min} - $${j.salary.max}` : '',
    }));
  },
};

// Optional: Remote Rocketship API (paid). Field names are read defensively; the log prints
// the fields of the first result so they can be checked on the first run.
async function rocketship(key) {
  const pick = (o, ...ks) => { for (const k of ks) { const v = k.split('.').reduce((a, p) => a?.[p], o); if (v != null && v !== '') return v; } return ''; };
  const d = await post('https://www.remoterocketship.com/api/openclaw/jobs/',
    { jobTitleFilters: ['Product Designer', 'UX Designer', 'UI Designer', 'Web Designer', 'Digital Designer'], locationFilters: ['United States'], itemsPerPage: 50 },
    { Authorization: `Bearer ${key}` });
  const list = d.jobOpenings || d.jobs || [];
  if (list[0]) console.log('Remote Rocketship fields:', Object.keys(list[0]).join(', '));
  return list.map(j => {
    const url = pick(j, 'applicationUrl', 'applyUrl', 'url', 'jobUrl', 'link');
    const loc = pick(j, 'location', 'locations', 'locationText');
    return {
      key: `rr:${pick(j, 'id', 'slug') || url}`, ats: 'Remote Rocketship', company: pick(j, 'company.name', 'companyName', 'company'),
      title: pick(j, 'title', 'roleTitle', 'jobTitle'), location: Array.isArray(loc) ? loc.join(' / ') : String(loc),
      workplace: pick(j, 'workplaceType', 'locationType', 'remoteType'), url,
      postedAt: pick(j, 'created_at', 'createdAt', 'postedAt', 'datePosted', 'publishedAt'),
      text: strip(pick(j, 'description', 'jobDescription', 'descriptionHtml', 'descriptionText')),
      pay: pick(j, 'salaryRange', 'salary', 'compensation'),
    };
  }).filter(j => j.title && j.url);
}

// 1. Check every board, 8 at a time.
const tasks = Object.keys(FETCHERS).flatMap(ats => (companies[ats] || []).map(slug => ({ ats, slug })));
const failures = [], found = [];
const runBoard = async ({ ats, slug }) => {
  try { found.push(...await FETCHERS[ats](slug)); }
  catch (e) { failures.push(`${ats}/${slug}: ${e.message}`); }
};
// Workday companies share servers and rate-limit hard, so they go one at a time with a pause.
const workdayQueue = (async () => { for (const t of tasks.filter(t => t.ats === 'workday')) { await runBoard(t); await sleep(1500); } })();
const rest = tasks.filter(t => t.ats !== 'workday');
let i = 0;
await Promise.all([workdayQueue, ...Array.from({ length: 8 }, async () => { while (i < rest.length) await runBoard(rest[i++]); })]);
const rrKey = process.env.REMOTE_ROCKETSHIP_KEY;
if (rrKey) {
  try {
    const norm = u => String(u).toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
    const have = new Set(found.map(j => norm(j.url)));
    const rr = (await rocketship(rrKey)).filter(j => !have.has(norm(j.url)));   // skip jobs already found at the source
    found.push(...rr);
  } catch (e) { failures.push(`remote rocketship: ${e.message}`); }
}

// Free job-site feeds. Both cache for about an hour, so they're checked hourly.
const FEED_QUERIES = ['product designer', 'ux designer', 'web designer', 'digital designer'];
async function himalayas() {
  const out = new Map();
  for (const q of FEED_QUERIES) for (let page = 1; page <= 3; page++) {
    const d = await get(`https://himalayas.app/jobs/api/search?q=${encodeURIComponent(q)}&country=US&page=${page}`);
    const list = d.jobs || d.data || [];
    for (const j of list) {
      const id = j.guid || j.applicationLink; if (!id || out.has(id)) continue;
      const pay = j.minSalary && (!j.salaryPeriod || /year|annual/i.test(j.salaryPeriod)) ? `$${j.minSalary} - $${j.maxSalary || j.minSalary}` : '';
      out.set(id, {
        key: `hm:${id}`, ats: 'Himalayas', company: j.companyName || '', title: j.title,
        location: ['Remote', (j.locationRestrictions || []).join(', ')].filter(Boolean).join(' · '), workplace: 'remote',
        url: j.applicationLink, sourceUrl: /^https:/.test(j.guid || '') ? j.guid : 'https://himalayas.app/jobs',
        postedAt: j.pubDate ? new Date(j.pubDate * 1000).toISOString() : null, text: strip(j.description || j.excerpt), pay,
      });
    }
    if (list.length < 20) break;
  }
  return [...out.values()];
}
async function weWorkRemotely() {
  const xml = await getText('https://weworkremotely.com/categories/remote-design-jobs.rss');
  const tag = (s, t) => (s.match(new RegExp(`<${t}[^>]*>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${t}>`)) || [])[1]?.trim() || '';
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, it]) => {
    const full = strip(tag(it, 'title')), i = full.indexOf(': ');
    const region = strip(tag(it, 'region'));
    const link = tag(it, 'link') || tag(it, 'guid');
    return {
      key: `wwr:${link}`, ats: 'We Work Remotely', company: i > 0 ? full.slice(0, i) : '', title: i > 0 ? full.slice(i + 2) : full,
      location: `Remote${region ? ' · ' + region : ''}`, workplace: 'remote', region, url: link, sourceUrl: link,
      postedAt: tag(it, 'pubDate') ? new Date(tag(it, 'pubDate')).toISOString() : null, text: strip(tag(it, 'description')),
    };
  }).filter(j => j.title && j.url && (!j.region || /usa|united states|anywhere|world|north america|americas/i.test(j.region)));
}
if (!state.feedsAt || now - new Date(state.feedsAt) > 55 * 60000) {
  const norm = u => String(u).toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  const ct = j => `${j.company}|${j.title}`.toLowerCase().replace(/[^a-z0-9|]+/g, ' ').trim();
  const haveUrl = new Set(found.map(j => norm(j.url))), haveCT = new Set(found.map(ct));
  for (const [name, fn] of [['himalayas', himalayas], ['we work remotely', weWorkRemotely]]) {
    try { found.push(...(await fn()).filter(j => !haveUrl.has(norm(j.url)) && !haveCT.has(ct(j)))); }   // the company's own board wins
    catch (e) { failures.push(`${name}: ${e.message}`); }
  }
  state.feedsAt = now.toISOString();
} else {
  for (const j of prev.jobs) if (/^(hm|wwr):/.test(j.key)) found.push({ ...j, carried: true });   // keep last hour's feed jobs
}

// 2. Score, fetch full descriptions where needed, flag reposts.
const prevByKey = new Map(prev.jobs.map(j => [j.key, j]));
const sig = j => [j.company, j.title, (j.location || '').split(/[\/,]/)[0]].map(s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()).join('|');
const fresh = [], jobs = [];
let details = 0;
for (const job of found) {
  if (blocked.has(String(job.company).toLowerCase())) continue;
  if (!track(job.title)) { if (!seen[job.key]) seen[job.key] = now.toISOString(); continue; }
  if (!job.text && job.detail) {
    const p = prevByKey.get(job.key);
    if (p?.description) { job.text = p.description; }
    else if (details < MAX_DETAILS) {
      details++;
      try { Object.assign(job, Object.fromEntries(Object.entries(await job.detail()).filter(([, v]) => v))); }
      catch (e) { failures.push(`${job.ats} detail ${job.key}: ${e.message}`); }
    }
  }
  delete job.detail;
  if (job.carried) { const { carried, ...kept } = job; jobs.push(kept); continue; }
  job.setup = extractSetup(job.text, job.location, job.workplace || '');
  job.payInfo = extractPay(job.text, job.pay);

  const isNew = !seen[job.key];
  let repostOf = null;
  if (isNew) {
    seen[job.key] = firstRun ? (job.postedAt || now.toISOString()) : now.toISOString();
    const old = sigs[sig(job)];
    if (!firstRun && old && old.key !== job.key && !old.run?.startsWith(runId) && now - new Date(old.at) < REPOST_DAYS * 864e5) repostOf = old.at;
    sigs[sig(job)] = { key: job.key, at: old?.at || seen[job.key], run: old && !old.run?.startsWith(runId) ? old.run : runId };
  }
  const s = scoreJob(job);
  if (!s || s.score < MIN_SCORE) continue;
  const firstSeen = seen[job.key];
  if (now - new Date(firstSeen) > KEEP_DAYS * 864e5) continue;
  const { text, pay, payInfo, workplace, region, ...rest } = job;
  const out = {
    ...rest, description: text, pay: payInfo, applyUrl: applyLink(job.ats, job.url), firstSeen, ...s,
    repostOf: repostOf || (prevByKey.get(job.key)?.baseline ? null : prevByKey.get(job.key)?.repostOf) || null,   // first-run flags were same-day duplicates, not reposts
    baseline: firstRun || prevByKey.get(job.key)?.baseline || false,
  };
  jobs.push(out);
  if (isNew && !firstRun && !out.repostOf) fresh.push(out);
}

// 3. Forget old ids and signatures so the files stay small.
const live = new Set(found.map(j => j.key));
for (const k of Object.keys(seen)) if (!live.has(k) && now - new Date(seen[k]) > 90 * 864e5) delete seen[k];
for (const [k, v] of Object.entries(sigs)) if (now - new Date(v.at) > 120 * 864e5) delete sigs[k];

jobs.sort((a, b) => new Date(b.firstSeen) - new Date(a.firstSeen));
await fs.mkdir(ROOT + 'data', { recursive: true });
await fs.mkdir(ROOT + 'docs/data', { recursive: true });
await fs.writeFile(SEEN, JSON.stringify(seen));
await fs.writeFile(SIGS, JSON.stringify(sigs));
await fs.writeFile(STATE, JSON.stringify(state));
await fs.writeFile(OUT, JSON.stringify({ updated: now.toISOString(), boards: tasks.length + (rrKey ? 1 : 0), failures, jobs }, null, 1));

// 4. Phone alerts through ntfy.sh (free app). Set NTFY_TOPIC as a GitHub secret. Reposts never alert.
const topic = process.env.NTFY_TOPIC;
if (topic) {
  for (const j of fresh.filter(j => j.score >= ALERT_SCORE).slice(0, 10)) {
    await fetch(`https://ntfy.sh/${topic}`, {
      method: 'POST',
      headers: { Title: `${j.title} at ${j.company}`.replace(/[^\x20-\x7e]/g, ''), Click: j.url, Tags: j.track, Priority: j.score >= 75 ? '4' : '3' },
      body: `${j.location || 'Location not listed'} · score ${j.score} · ${j.reasons.join(', ')}`,
    }).catch(() => {});
  }
}

const reposts = jobs.filter(j => j.repostOf).length;
console.log(`${tasks.length} boards${rrKey ? ' + Remote Rocketship' : ''}, ${found.length} jobs, ${jobs.length} matches, ${fresh.length} new, ${reposts} reposts flagged, ${details} descriptions fetched, ${failures.length} failed${firstRun ? ' (first run: baseline, no alerts)' : ''}`);
if (failures.length) console.log('Failed:\n  ' + failures.join('\n  '));
