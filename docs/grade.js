// First 50 grader, built from Alido's job grading rules.
// It reads what a posting REQUIRES (not which words appear), scores five weighted pillars,
// then applies caps for real gaps. The letter is capped by the weakest real requirement.
// Every result says it's an automated read: check the posting before deciding.
import { westernHours, clearance } from './extract.js';

const RANK = ['F', 'D', 'D+', 'C-', 'C', 'C+', 'B-', 'B', 'B+', 'A-', 'A'];
const toLetter = s => s >= 9.2 ? 'A' : s >= 8.5 ? 'A-' : s >= 8 ? 'B+' : s >= 7.5 ? 'B' : s >= 6.5 ? 'B-' : s >= 5.3 ? 'C+' : s >= 4.5 ? 'C' : s >= 4 ? 'C-' : s >= 3.5 ? 'D+' : s >= 2.5 ? 'D' : 'F';
const lower = (a, b) => RANK.indexOf(a) <= RANK.indexOf(b) ? a : b;
const step = (l, n = 1) => RANK[Math.max(0, RANK.indexOf(l) - n)];
const pts = l => [1, 2.5, 3.5, 4, 4.5, 5.3, 6.5, 7.5, 8, 8.5, 9.2][RANK.indexOf(l)];

// ---------- 1. Split the posting into required / preferred / duties ----------
// lines that are never requirements: physical demands, accommodation and EEO text, pay, benefits, travel
const NOT_REQ = /^\W*(type|trial|reports to|details|start date|contract (length|duration)|duration|employment type)\s*:|\b(to apply|please (send|include|submit|attach)|apply (via|through|with|by)|include a link|cover letter|final offer|offer will (depend|be based)|base (salary|pay)|total compensation|equity|bonus eligib\w+|scam|fraud\w*|phishing|never (ask|request) (you )?(for )?(money|payment|bank)|official (email|domain)|@[a-z0-9-]+\.(com|io|co)\b|our mission|we are an? |we'?re an? |founded in|headquartered|our values|core values|candidates? (located|based|living) in|preference (will be given|for candidates)|must (reside|live) in|located within|time ?zone preference|internet (connection|access|speed)|high[- ]speed internet|reliable internet|home office (setup|equipment)|equipment (will be )?provided|company[- ]provided (laptop|equipment)|originally posted|posted on|interview process|hiring process|phone screen|take[- ]home|portfolio review round|next steps in our|award[- ]winning|awards?\b|best (places|companies) to work|great place to work|named (one of|a top)|recognized (as|by)|our culture|work environment|office environment|noise level|extended periods|operate (standard )?(office )?equipment|use of (a )?(computer|office equipment)|standard office equipment|driver'?s'? licen[sc]e|driving licen[sc]e|proof of (auto |car |vehicle )?insurance|reliable transportation|own (a )?(car|vehicle)|lift|lifting|pounds|lbs\b|close vision|manual dexterity|prolonged (sitting|standing)|reasonable accommodation|equal (employment )?opportunity|eeo\b|regardless of (race|age)|background check|drug (test|screen)|e-?verify|salary|compensation|pay range|401\(?k|health insurance|pto\b|paid time off|benefits|travel(ing)? (up to|is|of|requirements?)|days (or fewer )?per year)\b|\$\s?\d{2,3}(,\d{3}|k)/i;
const TOOLS_RE = /\b(figma|sketch|jira|adobe|photoshop|illustrator|html|css|react)\b/i;
const HEAD = {
  pref: /\b(what makes you stand out|stand out|great fit if|bonus points|nice[- ]to[- ]have|preferred|bonus|plus(es)?\b|extra credit|ideally|it'?s a plus)/i,
  req: /\b(requirements?|what you'?ll need|our ideal candidate|knowledge,? skills,? (and|&) abilities|knowledge\/skills\/abilities|ksas?|position specifications|required|qualifications|must[- ]haves?|what you('ll)? (need|bring)|you have|who you are|about you|about you and the role|who we'?re looking for|the ideal candidate|ideal candidate|your experience|your background|what you('ll)? have|what we('?re| are) looking for|who we('?re| are) looking for|you should have|skills)\b/i,
  duty: /\b(responsibilities|key responsibilities|essential (duties|functions)|what you'?ll do|in this role|you will|day[- ]to[- ]day|what you'?ll own|your impact)\b/i,
  // about-the-role prose is context only, never scored
  context: /^\W*(about the role|the role|role overview|overview|the opportunity|about this role|about the job|about the position)\W*$/i,
  // screening lines: shown as information, never scored
  screen: /^\W*(not a (good |great )?fit if|this (role|job|position) (is|isn'?t) not for|this (role|job) isn'?t for|not for you if|not for)\b/i,
  // a tool list ("Design Stack") is one item
  stack: /^\W*((our|design|tech|product) )?(stack|tool ?kit|tools we use|our tools)\W*$/i,
  // headings that end the requirements: pay, perks, company info
  other: /^\W*(details|type|trial( period)?|reports to|how to apply|to apply|application (process|instructions)|why [A-Z][\w.]*( perks)?$|benefits|perks|compensation|salary|pay( range| transparency)?|what we offer|why (join|work)|about (us|the company|the team)$|our (values|culture|mission)|culture|location|equal opportunity|how we work|life at|why you'?ll love|what you'?ll love|working conditions|work(ing)? environment|physical (demands|requirements)|interview(ing)? process|hiring process|our process|what to expect)\b/i,
};
export function sections(text) {
  const out = { req: [], pref: [], duty: [], other: [], screen: [], stack: [], context: [] };
  let sawReqHead = false;
  let cur = 'other';
  // a paragraph of labeled sub-items ("Portfolio Excellence: ... Advanced Figma Expertise: ...") becomes one item per label
  // a section header in the middle of a line ("Remote, US Key Responsibilities: ...") starts its own line
  const HEADS_INLINE = /\s*\b(Key Responsibilities|Responsibilities|What You'?ll Do|What You Will Do|What You'?ll Bring|What You Will Bring|What We'?re Looking For|Minimum Qualifications|Preferred Qualifications|Basic Qualifications|Qualifications|Requirements|About You|Nice to Have|Bonus Points|Benefits|Perks|Why You'?ll Love[^:\n]{0,30}|(?:Desired|Required|Preferred|Minimum) (?:Hardware and Software |Technical )?(?:Competencies|Skills|Education and Experience|Education|Experience|Qualifications))\s*:?\s+(?=[A-Z0-9•\-*])/g;
  const src = String(text || '').replace(/[’‘]/g, "'").replace(HEADS_INLINE, (m, h) => `\n${h}:\n`);
  // run-on items split at each label: "Master Journey Mapping: ... Workshop Facilitation: ..."
  // one bullet is one item, label and all; only a run-on paragraph splits at sentences and labels
  const split = []; let nextIsBullet = false;
  for (const l of src.split('\n')) {
    const t = l.trim(); if (/^[•\-*–·]$/.test(t)) { nextIsBullet = true; continue; }
    const bullet = nextIsBullet || /^([•\-*–·]|\d+[.)])\s/.test(t); nextIsBullet = false;
    if (bullet || t.length < 160) { split.push(l); continue; }
    split.push(...l.split(/(?<=[a-z0-9)]\.)\s+(?=[A-Z0-9])/).flatMap(x => x.split(/(?<=[.;!])\s+(?=[A-Z][\w&/'’-]*(?:\s+[A-Z&][\w&/'’-]*){0,4}:\s)|\s+(?=[A-Z][a-z&/'’-]+(?:\s+[A-Z&][\w&/'’-]*){1,4}:\s)/)));
  }
  for (const raw of split) {
    const line = raw.trim(); if (!line || !/[a-z]{3}/i.test(line)) continue;   // blank or bullet-only lines are never items
    // a benefits, perks or notices header ends the requirements, however long it is ("Benefits available to all full-time Ramp employees (Global)")
    if (line.split(/\s+/).length <= 14 && !/[.!?]$/.test(line) && /\b(benefits|perks|what we offer|referral instructions|other notices|applicant privacy notice|privacy notice|your portfolio)\b/i.test(line)) { cur = 'other'; continue; }
    // under benefits, a country or region subheader is still benefits
    if (cur === 'other' && /^\W*(global|united states|u\.?s\.?a?\.?|canada|united kingdom|uk|emea|apac|europe|latam|india|australia)\W*$/i.test(line)) continue;
    // a short benefit fragment with no verb is never an item
    if (line.split(/\s+/).length <= 7 && /\b(stipend|insurance|medical|dental|vision|pto|parental leave|fertility|401\(?k\)?|rrsp|pension|wellness|membership|snacks|lunch|relocation|pet|virtual care|equipment|gym|commuter)\b/i.test(line)) { out.other.push(line); continue; }
    if (/\b(fair chance|beware of (recruiting )?scams?|privacy notice|referral instructions)\b/i.test(line)) { out.other.push(line); continue; }
    if (cur === 'stack' && line.split(/\s+/).length <= 4 && !HEAD.other.test(line) && !HEAD.req.test(line) && !HEAD.screen.test(line)) { out.stack.push(line.replace(/^[•\-*–·]\s*/, '')); continue; }
    if (/^\W*(you'?d|you would|you'?ll) be a great fit if\b/i.test(line) && line.length < 70) { cur = 'pref'; continue; }
    if (line.split(/\s+/).length <= 3 && /\.$/.test(line) && !TOOLS_RE.test(line)) continue;   // a value label like "Take ownership."
    // a heading is short: a bullet, or a line of more than 6 words ("Proficiency in Figma ... (required)"), is content
    const isHead = line.length < 70 && !/[.!]$/.test(line) && !/^([•\-*–·]|\d+[.)])\s/.test(line) && line.split(/\s+/).length <= 6 && !/\b(is|are) (a |an )?(strong |big |huge )?(plus|bonus)\b/i.test(line);
    if (isHead) { if (HEAD.context.test(line)) { cur = 'context'; continue; } if (HEAD.screen.test(line)) { cur = 'screen'; continue; } if (HEAD.stack.test(line)) { cur = 'stack'; continue; } if (HEAD.other.test(line)) { cur = 'other'; continue; } const k = ['pref', 'req', 'duty'].find(k => HEAD[k].test(line)); if (k) { cur = k; if (k === 'req') sawReqHead = true; continue; }
      // a sub-heading like "Education:" or "Position Specifications" is a label, not a requirement
      // a standalone Title Case line ("Desired Hardware and Software Competencies") is a label, never an item
      const words = line.replace(/:$/, '').split(/\s+/), caps = words.filter(w => /^[A-Z&]/.test(w)).length;
      if (/^(what|who|why|how|your|about|our|where|when|meet)\b/i.test(line) && words.length <= 6 && !/[.,]/.test(line)) { cur = 'other'; continue; }
      if (/:\s*$/.test(line) || (words.length <= 8 && caps / words.length >= 0.6 && !/[.,]/.test(line))) { if (/\b(experience|education|skills|abilities|knowledge|qualifications|specifications|competencies)\b/i.test(line) ) cur = 'req'; continue; } }
    const aboutCompany = /^\W*(we|we're|our|at [A-Z][\w&.'-]*|today,|together,|join (us|our)|founded|since \d{4})\b/i.test(line) && !/\byou('ll| will)\b/i.test(line);
    if (aboutCompany || NOT_REQ.test(line) || /@[a-z0-9-]+\.[a-z]{2,}/i.test(line) || /\b(this (role|position) is (fully )?remote|remote[- ]first company)\b/i.test(line)) { out.other.push(line); continue; }   // physical demands, legal text, pay, perks, travel
    // inline hints inside a line ("Preferred: ...", "Required: ...")
    const inline = ['pref', 'req'].find(k => new RegExp('^(' + HEAD[k].source + ')\\s*[:\\-]', 'i').test(line));
    out[inline || cur].push(line);
  }
  // short trait bullets (self-starter, innovator, customer obsessed...) are shown as information, never scored
  const TRAIT = /\b(self[- ]starter|innovat\w+|fast[- ]paced|customer[- ]obsess\w*|category builder|growth mindset|scrappy|bias (for|to) action|team player|passionate|hungry|resilient|entrepreneurial|go-getter|hustle|humble|gritty|owner'?s mindset|builder)\b/i;
  out.traits = out.req.filter(l => l.split(/\s+/).length <= 9 && TRAIT.test(l)); out.req = out.req.filter(l => !out.traits.includes(l));
  if (out.stack.length) out.req.push(out.stack.join(', '));   // the whole stack is one item
  out.req.push(...out.pref.filter(l => /\(required\)/i.test(l))); out.pref = out.pref.filter(l => !/\(required\)/i.test(l));   // "(required)" wins, even in a "great fit if" list
  if (sawReqHead && !out.req.length) out.incomplete = true;   // a requirements header with nothing read under it
  // No headings found: treat everything as required (never inflate)
  if (!out.req.length && !out.duty.length) { out.req = out.other; out.other = []; }
  else if (!out.req.length && out.duty.length) { out.req = out.duty.slice(0, Math.ceil(out.duty.length / 2)); out.reqFromDuties = true; }   // no Qualifications: the first half of the duties stand in
  // "X and/or Y" (or "X or Y"): when one option is something you have, the line is met, so it can't cap or add a gap
  const HAVE = /\b(e-?commerce|dtc|direct[- ]to[- ]consumer|consumer|retail|web(sites?)?|landing pages?|marketing sites?|growth|conversion|cro|a\/b|experiment\w*|figma|responsive|digital)\b/i;
  const besideOr = l => [...l.matchAll(/([\w/+-]+(?:\s+[\w/+-]+){0,2})\s+(?:and\/)?or\s+([\w/+-]+(?:\s+[\w/+-]+){0,2})/gi)].some(m => HAVE.test(m[1]) || HAVE.test(m[2]));
  for (const k of ['req']) { const met = out[k].filter(l => /\band\/or\b|\bor\b/i.test(l) && besideOr(l.replace(/[,;]?\s*\b(preferably|ideally)\b.*$/i, '')) && !DOMAIN_RE.test(l)); out.met = (out.met || []).concat(met); out[k] = out[k].filter(l => !met.includes(l)); }
  // a hard requirement with a "preferably / ideally / preferred / a plus" clause: the hard part stays Required, the rest is Preferred
  const SOFT_CLAUSE = /(\s*[,;]\s*|\s+\(|\s+)(?=(preferably|ideally|bonus if|nice to have|with [^,.()]{0,60}(preferred|a (strong |big )?plus))\b)|\s*\((?=[^)]*\b(a (strong |big )?plus|preferred|preferably|ideally)\b)/i;
  for (const k of ['req']) out[k] = out[k].flatMap(l => {
    const m = l.match(SOFT_CLAUSE); if (!m || m.index < 15) return [l];
    const hard = l.slice(0, m.index).replace(/[\s,;(]+$/, ''), rest = l.slice(m.index).replace(/^[\s,;(]+|\)\s*\.?$/g, '');
    out.pref.push(rest.charAt(0).toUpperCase() + rest.slice(1)); return [hard];
  });
  // a line marked as a plus or not required is preferred, even under a Requirements heading
  const soft = /\b(a plus|is a plus|are a plus|preferred|nice[- ]to[- ]have|bonus|not required)\b|^\W*(ideally|plus)\b/i;
  const isSoft = l => soft.test(l.replace(/\([^)]*\)/g, '')) && !/\(required\)/i.test(l);
  for (const k of ['req', 'duty']) { out.pref.push(...out[k].filter(isSoft)); out[k] = out[k].filter(l => !isSoft(l)); }
  return out;
}
const inAny = (re, ...parts) => parts.flat().some(l => re.test(l));

/* Step 1 of grading: each required line marked Met, Partial or Missing against your profile.
   Checked in order, so a line that also names something you lack is Missing, not Met. */
// physical-product disciplines you have never worked in; their domain words never count as your design work
const DOMAIN_RE = /\b(apparel|fashion|garments?|textiles?|fabrics?|footwear|shoes?|jewel(ry|lery)|industrial design|interior design|pattern ?making|patterns? makers?|physical products?|denim|knitwear|wovens?|wash(es)? development|washes|tech packs?|cad flats|flats|trims|sewing|silhouettes?|mills|laundries|fit (sessions|reviews)|garment construction|soft goods|hardgoods|accessories design)\b/i;
const domainWords = t => [...new Set((t.match(new RegExp(DOMAIN_RE.source, 'gi')) || []).map(w => w.toLowerCase()))].slice(0, 3).join(', ');
const PROFILE = [
  ['Missing', 'Domain not in your profile', DOMAIN_RE, 'None; your design work is digital, not physical product'],
  ['Missing', 'Technical documentation or docs', /\b(documentation|docs\b|technical writ\w+|technical content|knowledge bases?|developer docs|api reference)\b/i, 'None direct; your clearest-writing example, like a Lab case study'],
  ['Missing', 'Infrastructure, developer or technical products', /\b(infrastructure|developer (tools?|experience|products?|platforms?)|devtools|apis?\b|networking|vpn|cloud|security products?|technically (sophisticated|complex)|technical (audiences?|products?|users|applications?))\b/i, 'None direct; consumer e-commerce at scale'],
  ['Missing', 'B2B, SaaS or enterprise products', /\b(b2b|business[- ]to[- ]business|enterprise|saas)\b/i, 'Consumer e-commerce at scale; name any internal tools you designed'],
  ['Missing', 'Designing AI interfaces', /\b(design\w*|craft\w*|shap\w*|build\w*)\b[^.;]{0,60}\b(ai|llm|chat|agent\w*|conversational|copilot|assistant)\b[^.;]{0,30}\b(experiences?|interfaces?|features?|products?|states?|ux|flows?)\b|\blow[- ]confidence\b|\b(llm|agentic|conversational|chat) (interfaces?|experiences?|ux|design)\b|\bai[- ](native|powered) (products?|experiences?|interfaces?|features?)\b/i, 'Your Lab work prototyping with Claude, if it shows real AI feature UI'],
  ['Missing', 'Native iOS, Android or desktop apps', /\b(native (ios|android|mobile|desktop|apps?)|ios and android|android and ios|(ios|android) apps?|desktop (apps?|applications?)|swiftui)\b/i, 'Responsive mobile web for e-commerce'],
  ['Missing', 'Managing designers', /\b(manag\w* (a team of |the )?designers|line manag\w*|direct reports?|hiring (and|&) (developing|growing)|build(ing)? (and lead(ing)?)? a design team)\b/i, 'None formal; you have not managed a design team'],
  ['Missing', 'Art direction or brand-led creative', /\b(art direct\w*|brand (identity|identities|creative|campaigns?)|campaign creative)\b/i, 'None honest; your work is conversion-focused web'],
  ['Missing', 'Admin tools and multi-user workflows', /\b(admin(istrative|istrator)? (tools?|consoles?|panels?|portals?|interfaces?)|back[- ]office|power users?|multi[- ](user|role|tenant)|role[- ]based|internal tools?|staff[- ]facing)\b/i, 'Customer-facing e-commerce flows, not back-office tools'],
  ['Missing', 'Regulated domain experience', /\b(hipaa|healthcare|health ?tech|clinical|fintech|banking|insurtech|insurance (industry|products?|carriers?|companies|domain|space)|legal tech|regulated (industr\w+|domains?|environments?))\b/i, 'None direct'],
  ['Missing', '3D, game, motion or hardware design', /\b(3d|game (design|ui)|unity|unreal|hardware|industrial design|motion (design|graphics)|after effects|lottie|animation)\b/i, 'None direct'],
  ['Missing', 'Writing production code', /\b([Pp]roduction code|[Ff]ront[- ]end ([Dd]evelopment|[Ee]ngineering|[Cc]ode)|React(JS|\.js)?|TypeScript|Typescript|SwiftUI|Swift|Kotlin|Vue(\.js)?|Angular)\b/, 'None; you prototype, not ship code'],
  ['Missing', 'UX or design certification', /\b(certif\w+|nn\/g|nielsen norman|hfi|cuxp|google ux)\b/i, 'None; you hold no UX or design certifications'],
  ['Missing', 'Formal user research (running or moderating studies)', /\b(conduct\w*|lead\w*|run\w*|moderat\w*|plan\w*|formal|own\w*)\b[^.;]{0,40}\b(user research|research|usability|interviews|studies)\b|\b(research|usability) (studies|methods|leadership|program)\b/i, 'Informal research and post-launch data reviews (GA4, Clarity)'],
  ['Missing', 'Owning a design system', /\b(own|build|lead|establish|create|architect)\w*[^.,;]{0,30}design system|design system (owner|lead)/i, 'Systematic Figma component workflows, contributing not owning'],
  ['Met', 'CRO and analytics-informed design', /\b(cro|conversion rate optimi[sz]ation|cro fundamentals|analytics[- ]informed|data[- ]informed|data[- ]driven (design|decisions?)|informed by (data|analytics))\b/i],
  ['Partial', 'Brand guidelines', /\bbrand (guidelines|standards|systems?|voice)\b/i, 'Applied brand guidelines across e-commerce sites'],
  ['Partial', 'Running experiments yourself', /\b(a\/b|experiment\w*|split tests?|hypothes\w+)\b/i, 'Growth+ funnel tests, 2.23% CVR (small sample, directional)'],
  ['Partial', 'User research and usability testing', /\b(user research|usability|user interviews?|research\w*)\b/i, 'Informal research and post-launch data reviews'],
  ['Partial', 'Accessibility standards', /\b(accessib\w+|wcag|a11y|section 508)\b/i, 'WCAG-checked color palette in First 50 (Lab)'],
  ['Partial', 'Data analysis', /\b(sql|data analysis|quantitative|analytics)\b/i, 'Reading GA4 and test results for conversion work'],
  ['Partial', 'Facilitation and workshops', /\b(workshops?|facilitat\w+)\b/i, 'Stakeholder reviews and handoffs'],
  ['Partial', 'Mentoring designers', /\bmentor\w*\b/i, 'Informal guidance; no formal mentoring'],
  ['Partial', 'Coding or code prototypes', /\b(html|css|javascript|coding|code)\b/i, 'Prototyping support with Claude'],
  ['Met', 'E-commerce, consumer or web work', /\b(e-?commerce|dtc|direct[- ]to[- ]consumer|b2c|consumer|retail|shopify|checkout|transactional|purchase flows?|landing pages?|marketing sites?|websites?|web)\b/i],
  ['Met', 'Conversion and growth', /\b(conversion|cro|(?<!high-)growth(?!\s*(brands?|compan\w+|stage|mindset|startups?))|funnels?|onboarding)\b/i],
  ['Met', 'Figma, prototyping and visual craft', /\b(figma|sketch|prototyp\w+|visual design|visual concepts?|composition|ui design|interaction design|wireframes?|typography|layout|visual hierarchy|design systems?|components?|craft)\b/i],
  ['Met', 'Portfolio of shipped work', /\bportfolio\b/i],
  ['Met', 'Understanding software products', /\bunderstanding of (software|digital|tech(nology)?|saas) products?\b/i],
  ['Met', 'Collaboration and communication', /\b(communicat\w+|collaborat\w+|cross[- ]functional|stakeholders?|present\w*|storytelling|partner\w*|feedback|critique)\b/i],
  ['Met', 'Design experience', /\b(\d{1,2}|two|three|four|five|six|seven|eight)\+?\s*(-|–|to)?\s*\d*\s*(years|yrs)\b/i],
  ['Met', 'Working style', /\b(agile|scrum|ambiguity|ambiguous|open-ended|accountab\w+|follow(s)? through|judgment|explor\w+ new|ownership|self[- ]starter|detail|curious|autonom\w+|remote|priorities|fast[- ]paced|adapt\w*|quickly|change)\b/i],
];
const YOUR_YEARS = 10;
const concept = l => l.split(' · ')[0];   // a label without the quoted words
// tools your profile shows; anything else named is checked one by one
const MY_TOOLS = /^(figma|figjam|jira|google analytics|ga4|microsoft clarity|clarity|wix|claude)$/i;
const TOOLS = /\b(figma|figjam|sketch|adobe xd|xd|photoshop|illustrator|indesign|after effects|adobe creative (suite|cloud)|jira|confluence|miro|mural|maze|usertesting|hotjar|google analytics|ga4|microsoft clarity|fullstory|amplitude|mixpanel|optimizely|vwo|shopify|webflow|framer|protopie|principle|invision|zeplin|notion|asana|lovable|wix|claude|chatgpt|copilot|dovetail|lookback|tableau|looker)\b/gi;
const TOOL_KIN = [/^(hotjar|contentsquare|fullstory|microsoft clarity|clarity|crazy ?egg|mouseflow|quantum metric|heap|lucky orange)$/i, /^(google analytics|ga4|amplitude|mixpanel|adobe analytics|heap)$/i, /^(figma|sketch|adobe xd|xd|invision)$/i, /^(jira|asana|linear|trello|monday|clickup)$/i];
const kinOfMine = t => TOOL_KIN.some(g => g.test(t) && ['figma', 'jira', 'google analytics', 'ga4', 'microsoft clarity', 'clarity'].some(m => g.test(m)));
const INFORMAL = /^(Formal user research|Owning a design system)/;   // you have informal experience in these
const UNCLEAR = /\b(licens(e|ed) (to|in)|authoriz\w+ to work|work authorization|citizen\w*|clearance)\b/i;   // certifications are known: you have none
const GENERIC = /\b(design(ing|ed|s)?\b(?! (agency|requests?))|systems thinking|cohesive|user[- ]centered|problem[- ]solv\w+|detail|craft)\b/i;
// the words in the item that earned its label, so every label comes from the item's own words
const why = (re, text) => { const m = text.match(re); return m ? ` · "${m[0].trim().slice(0, 40)}"` : ''; };
function rate(text) {
  const body = text.replace(/^[^:]{2,50}:\s+/, '');   // a label like "Research Mastery:" is not part of the ask
  // a physical-product domain beats every other match: its tools, research and expertise are that discipline
  if (DOMAIN_RE.test(body) && !(/\b\d{1,2}\+?\s*(years|yrs)\b/i.test(body))) return { status: 'Missing', label: `Domain not in your profile: ${domainWords(body)}`, bridge: 'None; your design work is digital, not physical product' };
  if (/\b(est|edt|et|eastern)\b[^.]{0,20}\b(hours|time|zone)\b|\b(hours|time ?zone)\b[^.]{0,20}\b(est|edt|eastern)\b/i.test(body)) return { status: 'Met', label: 'You work on Eastern time · "' + (body.match(/\b(est|edt|eastern)\b/i) || [''])[0] + '"', bridge: '' };
  // AI: using it in your workflow is yours; designing AI experiences is not; responsible-AI judgment is partial
  if (/\b(responsible ai|ethical ai|ai ethics|ai (safety|governance|risks?)|bias in ai)\b/i.test(body)) return { status: 'Partial', label: 'Responsible-AI judgment' + why(/responsible ai|ethical ai|ai ethics|ai (safety|governance|risks?)|bias in ai/i, body), bridge: '' };
  const aiDesign = PROFILE.find(x => x[1] === 'Designing AI interfaces');
  const usingAI = /\b(tools?|workflows?|fluen\w*|curio\w*|leverag\w*|using|use of|comfortable with|experiment\w* with)\b/i.test(body) && !/\b((llm|chat|agent\w*|conversational|ai)[- ](interfaces?|experiences?|features?|products?) (for|that)|ai[- ]powered features?|features? powered by ai|for (our )?(users|customers|members))\b/i.test(body);
  if (aiDesign[2].test(body) && !usingAI) return { status: 'Missing', label: 'Designing AI interfaces' + why(aiDesign[2], body), bridge: aiDesign[3] };
  if (/\b(ai|llms?|gen ?ai|generative|chatgpt|claude|copilot|lovable)\b/i.test(body)) return { status: 'Met', label: 'AI-assisted workflow' + why(/\b(ai[\w -]{0,20}|llms?|gen ?ai|generative \w+|chatgpt|claude|copilot|lovable)\b/i, body), bridge: 'Prototyping and research synthesis with Claude' };
  // named tools, one by one
  const tools = (body.match(TOOLS) || []).filter((t, i, a) => a.findIndex(x => x.toLowerCase() === t.toLowerCase()) === i);   // as written in the posting
  if (tools.length && !/\b(such as|including|for example|e\.g\.?|like)(?!\w)/i.test(body)) {
    const mine = tools.filter(t => MY_TOOLS.test(t) || kinOfMine(t)), other = tools.filter(t => !MY_TOOLS.test(t) && !kinOfMine(t));
    const any = /\bor\b/i.test(body);
    if (!other.length || (any && mine.length)) return { status: 'Met', label: `Tools you use: ${mine.join(', ')}`, bridge: '' };
    if (!mine.length) return { status: 'Unclear', label: `Verify: ${other.join(', ')}`, bridge: '' };   // tools your profile doesn't mention
    return { status: 'Partial', label: `You use ${mine.join(', ')}; verify ${other.join(', ')}`, bridge: '' };
  }
  // "such as / including / for example / e.g.": the list is examples, covering one earns it
  const ex = body.match(/^(.*?)\b(such as|including|for example|e\.g\.?|like)\b[,:]?\s*(.+)$/i);
  if (ex && !DOMAIN_RE.test(ex[1])) {
    const items = ex[3].replace(/^[.\s:,]+/, '').replace(/[).]+$/, '').split(/\s*[,;]\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/).filter(x => x.length > 1);
    const hits = items.map(x => { const h = PROFILE.find(([, , re]) => re.test(x)); const t = (x.match(TOOLS) || [])[0] || (x.match(/\b(contentsquare|crazy ?egg|mouseflow|quantum metric|heap|lucky orange|adobe analytics|linear|trello|clickup)\b/i) || [])[0]; return t ? [MY_TOOLS.test(t) || kinOfMine(t) ? 'Met' : 'Unclear', x] : h ? [h[0], x] : null; }).filter(Boolean);
    const met = hits.find(h => h[0] === 'Met'), part = hits.find(h => h[0] === 'Partial');
    const exTools = items.map(x => (x.match(TOOLS) || [])[0]).filter(Boolean);
    if (!met && exTools.length && exTools.length >= items.length - 1) return { status: 'Unclear', label: `Verify: ${exTools.join(', ')}`, bridge: '' };
    const methods = /\b(research|usability|stud(y|ies)|interviews?|testing methods)\b/i.test(ex[1]);
    if (met && methods) return { status: 'Partial', label: `Research methods, no formal studies (you have ${met[1].slice(0, 30)})`, bridge: 'Informal research and post-launch data reviews (GA4, Clarity)' };
    if (met && /\b(build\w*|own\w*|creat\w*|lead|leading|spearhead\w*|establish\w*|architect\w*)\b[^.]{0,40}\b(design systems?|systems?|librar\w+|programs?|practices?|frameworks?|process\w*|strateg\w+)\b/i.test(ex[1])) return { status: 'Partial', label: `You have contributed, not owned · "${(ex[1].match(/\b(build\w*|own\w*|creat\w*|lead\w*|spearhead\w*|establish\w*|architect\w*)\b/i) || [''])[0]}"`, bridge: 'Systematic Figma component workflows, contributing not owning' };
    const kinT = met && (met[1].match(TOOLS) || [])[0];
    if (met && kinT && !MY_TOOLS.test(kinT)) return { status: 'Met', label: `Same kind of tool you use counts for ${kinT}`, bridge: '' };
    if (met) return { status: 'Met', label: `One of the examples is yours: ${met[1].slice(0, 40)}`, bridge: '' };
    if (part) return { status: 'Partial', label: `Closest example: ${part[1].slice(0, 40)}`, bridge: '' };
  }
  // "X or Y": covering either side satisfies it
  if (/\s+or\s+/i.test(body) && !/\b(ability|able) to\b/i.test(body) && !DOMAIN_RE.test(body)) {
    const alts = body.split(/\s+or\s+/i);
    const met = alts.map(a => PROFILE.find(([st, , re]) => st === 'Met' && re.test(a))).find(Boolean);
    const missing = PROFILE.find(([st, , re]) => st === 'Missing' && re.test(body));
    if (met) return { status: 'Met', label: met[1] + why(met[2], alts.find(a => met[2].test(a))) + ' (one side of an "or")', bridge: '' };
  }
  let r = rateCore(text);
  if (r && /\b(even if you haven'?t|even if you have not|or equivalent|or similar|or comparable)\b/i.test(body) && r.status !== 'Met') r = { ...r, status: r.status === 'Missing' ? 'Partial' : 'Met', label: r.label + ' (relaxed by the posting)' };
  // "familiarity with" something you have done informally is Partial at minimum
  if (r && r.status === 'Missing' && INFORMAL.test(r.label) && /\b(familiar\w*|exposure|awareness|working knowledge|understanding of|basic)\b/i.test(body)) return { ...r, status: 'Partial', label: r.label.replace(/^Formal user research.*$/, 'Familiarity with research (you have informal experience)').replace(/^Owning a design system.*$/, 'Familiarity with design systems (you contribute to them)') };
  return r;
}
function rateCore(text) {
  if (/\b(bachelor'?s?|degree|b\.?a\.?|b\.?s\.?|bfa|mfa|diploma)\b/i.test(text)) {
    if (/\bequivalent\b/i.test(text) || /\bpreferred\b/i.test(text)) return null;   // "or equivalent practical experience" isn't counted
    return { status: 'Unclear', label: 'Degree field, verify yours matches', bridge: '' };
  }
  if (/\bclearance\b/i.test(text) && /\b(ability to obtain|able to obtain|eligib\w+|willing\w* to obtain|obtain one)\b/i.test(text)) return { status: 'Met', label: 'Clearance only needs to be obtainable', bridge: '' };
  if (UNCLEAR.test(text)) return { status: 'Unclear', label: 'Verify: ' + text.match(UNCLEAR)[0].toLowerCase(), bridge: '' };
  const y = text.match(/\b(\d{1,2})(?:\s*(?:-|–|to)\s*(\d{1,2}))?\+?\s*(?:years|yrs)\b/i);
  const lacking = PROFILE.find(([st, , re]) => st === 'Missing' && re.test(text));
  const partly = PROFILE.find(([st, , re]) => st === 'Partial' && re.test(text));
  if (y && lacking) return { status: 'Missing', label: lacking[1] === 'Domain not in your profile' ? `Different discipline: ${y[0]} of ${domainWords(text)}` : lacking[1] + why(lacking[2], text), bridge: lacking[3] || '' };
  if (y && partly) return { status: 'Partial', label: partly[1] + (/\b(lead|leads|leading|expert\w*|deep|extensive|advanced)\b/i.test(text) ? ', at a lead or expert level' : ''), bridge: partly[3] || '' };
  if (y && !lacking) return +y[1] <= YOUR_YEARS
    ? { status: 'Met', label: `You have ${YOUR_YEARS}+ years${+(y[2] || y[1]) < YOUR_YEARS - 2 ? ', above what they ask' : ''}`, bridge: '' }
    : { status: 'Partial', label: `Asks for ${y[1]}+ years`, bridge: '' };
  const hit = PROFILE.find(([, , re]) => re.test(text));
  const STRONG = /^(E-commerce|Conversion|Figma)/;   // what your profile shows at an expert level
  if (/\b(lead|leads|leading|expert\w*|advanced|deep|master\w*)\b/i.test(text)) {
    // a list splits at commas, semicolons and a final "and"; an "or" joins only the two items beside it
    const parts = text.replace(/^[^:]*:\s*/, '').replace(/\.$/, '').split(/\s*[,;]\s*(?:and\s+)?|\s+and\s+(?=[^,]*$)/).map(x => x.trim()).filter(x => x.length > 2);
    const skillish = x => PROFILE.some(([, , re]) => re.test(x)) || /\b(testing|research|mapping|analytics|sorting|interviews?|prototyp\w*|figma|journey|workshops?|surveys?)\b/i.test(x);
    if (parts.length >= 2 && parts.filter(skillish).length >= 2) {
      const deep = parts.filter(x => x.split(/\s+or\s+/i).some(alt => { const h = PROFILE.find(([, , re]) => re.test(alt)); return h && h[0] === 'Met' && STRONG.test(h[1]); })).length;
      const partly = parts.filter(x => x.split(/\s+or\s+/i).some(alt => { const h = PROFILE.find(([, , re]) => re.test(alt)); return h && (h[0] === 'Partial' || (h[0] === 'Met' && !STRONG.test(h[1]))); })).length;
      const label = `Expert level across a list of ${parts.length}: ${deep} in depth${partly ? `, ${partly} partly` : ''}`;
      return { status: deep / parts.length > 0.5 ? 'Met' : 'Partial', label, bridge: '' };
    }
  }
  if (hit && hit[0] === 'Met' && /\b(lead|leads|leading|expert\w*)\b/i.test(text) && !STRONG.test(hit[1])) return { status: 'Partial', label: hit[1] + ', at a lead or expert level', bridge: '' };
  if (!hit && /\b(lead|leads|leading|expert\w*)\b/i.test(text)) return { status: 'Partial', label: 'Asks for a lead or expert level', bridge: '' };
  if (hit && hit[1] === 'Domain not in your profile') return { status: 'Missing', label: `Domain not in your profile: ${domainWords(text)}`, bridge: hit[3] };
  if (hit) return { status: hit[0], label: hit[1] + (hit[0] === 'Partial' && /\b(lead|leads|leading|expert\w*|advanced|deep)\b/i.test(text) ? ', at a lead or expert level' : '') + why(hit[2], text), bridge: hit[3] || '' };
  const gist = text.replace(/^[^:]{2,50}:\s+/, '').replace(/^[•\-*–·]\s*/, '').split(/\s+/).slice(0, 7).join(' ');
  return GENERIC.test(text) ? { status: 'Met', label: 'Core product design work' + why(GENERIC, text), bridge: '' } : { status: 'Partial', label: `Not clearly in your profile · "${gist}${text.split(/\s+/).length > 7 ? '…' : ''}"`, bridge: '' };
}
function checkRequirements(s) {
  const items = [];
  // duties asking for more ownership in a discipline you cover: Partial or Missing and named as gaps, never a cap
  const OWN = /\b(lead|leads|leading|own|owns|owning|ownership of|run\w*|conduct\w*|plan\w*|establish\w*|build\w*|driv\w*|set(ting)? up|define\w*|champion\w*|facilitat\w*|moderat\w*)\b/i;
  const asReq = new Set(s.reqFromDuties ? s.req : []);
  for (const text of s.duty) { if (asReq.has(text)) continue;
    const r = rate(text); const hit = r && r.status !== 'Met' && r.status !== 'Unclear' ? [r.status, r.label, null, r.bridge] : null;
    if (hit) { const own = OWN.test(text); items.push({ text, kind: 'Duty', own, status: hit[0], label: hit[1] + (own && hit[0] === 'Partial' && !/^Expert level/.test(hit[1]) ? ', with more ownership than you have had' : ''), bridge: hit[3] || '' }); } }
  for (const text of s.req) { const r = rate(text); if (r) items.push({ text, kind: /\(required\)/i.test(text) ? 'Required' : 'Required', ...r }); }
  for (const text of s.met || []) items.push({ text, kind: 'Required', status: 'Met', label: 'One of the options is yours', bridge: '' });
  for (const text of s.pref || []) { const r = rate(text); if (r) items.push({ text, kind: /\bplus|bonus\b/i.test(text) ? 'Plus' : 'Preferred', ...r }); }
  return items;
}
const countIn = (re, ...parts) => parts.flat().filter(l => re.test(l)).length;

// ---------- 2. Caps (section 6 of the rules) ----------
const CAPS = [
  { id: 'code', cap: 'D', test: s => countIn(/\bReact(JS|\.js)?\b/, s.req, s.duty) + countIn(/\b(typescript|pull requests?|merged prs?|\bgit\b|github|rest(ful)? apis?|deploy(ing|ment)? (to|code)|front[- ]end (engineering|development))\b/i, s.req, s.duty) >= 2,
    gap: 'Production code: React, TypeScript, pull requests or deployment', bridge: 'None honest; this is a design engineer role' },
  { id: 'game', cap: 'D', test: s => inAny(/\b(game design|live[- ]?ops|economy design|progression|reward systems?|shipped (a )?games?)\b/i, s.req, s.duty),
    gap: 'Shipped game, progression or live-ops design', bridge: 'None honest' },
  { id: 'mobile', cap: 'C', test: s => inAny(/\b(native (ios|android|mobile|desktop|apps?)|ios and android|android and ios|ios\/android|(ios|android) apps?|desktop (apps?|applications?|software)|mobile and desktop (apps?|applications?)|shipped (mobile|ios|android)|mobile apps? portfolio)\b/i, s.req, s.duty),   // native iOS, Android or desktop apps as core work
    gap: 'Shipped native iOS or Android work', bridge: 'LinkedIn mobile job search redesign (concept)' },
  { id: 'research', cap: s => countIn(/\b(user research|usability (testing|studies|sessions)|customer interviews|member research|moderat\w+|research (studies|plans|program)|beta (groups|program))\b/i, s.duty, s.req) >= 2 ? 'C+' : 'B-',
    // "participate in" or "apply insights from" research is Partial, not a cap: only running or moderating studies counts
    test: s => inAny(/\b(moderat\w+|(conduct|run|lead|plan|facilitat)\w* (and \w+ )?(user |usability |customer )?(research|studies|interviews|usability (tests?|testing|sessions))|usability (testing|studies|sessions) (with|for)|research (plans|program))\b/i, s.req.filter(l => !/\b(participate|apply|applying|insights|incorporat)\w*/i.test(l)), s.duty.filter(l => !/\b(participate|apply|applying|insights|incorporat)\w*/i.test(l))),
    gap: 'Running user research or usability studies', bridge: 'GA4 and Microsoft Clarity behavior analysis, GA4 rebuild (concept)' },
  { id: 'system', cap: 'B-', test: s => inAny(/\b((own|build|lead|architect|establish|create)\w*[^.,;]{0,30}design system|(build|create|own|architect)\w*[^.,;]{0,30}(design tokens|figma variables)|multi[- ]file librar\w*)\b/i, s.req, s.duty),   // use, maintain or contribute is not ownership
    gap: 'Owning or building a production design system', bridge: 'NBC Sports four-brand design system (concept)' },
  { id: 'claude', cap: 'C+', test: s => inAny(/\b(claude code|cursor|agentic (ai|tools|coding)|vibe[- ]cod\w*|ai[- ]native (design|workflows))\b/i, s.req) || inAny(/\b(demonstrat\w+|show)\b[^.]{0,50}\b(ai|claude|cursor)\b[^.]{0,30}\binterview/i, s.req, s.duty, s.other),
    gap: 'Daily agentic AI or Claude Code use, likely tested', bridge: 'JetTank and GA4 rebuild, built with Claude and Figma Make (still learning Claude Code)' },
  { id: 'motion', cap: 'C', test: s => inAny(/\b(after effects|rive|lottie|motion design|motion graphics|video (editing|production)|print|out[- ]of[- ]home|booths?|swag|illustration)\b/i, s.req, s.duty),
    gap: 'Motion, video, brand or print craft as a core duty', bridge: 'Visual and web craft; no motion portfolio' },
  { id: 'b2b', cap: 'C+', test: s => inAny(/\b(b2b|business[- ]to[- ]business|enterprise (saas|software|products?|customers?)|saas products?)\b/i, s.req),
    gap: 'B2B or enterprise SaaS product experience', bridge: 'Consumer e-commerce at scale; name any internal tools or admin work you have done' },
  { id: 'aiui', cap: 'C+', test: s => inAny(/\b(design\w*|craft\w*|shap\w*|build\w*)\b[^.;]{0,60}\b(ai|llm|chat|agent\w*|conversational|copilot|assistant)\b[^.;]{0,30}\b(experiences?|interfaces?|features?|products?|states?|ux|flows?)\b|\blow[- ]confidence\b|\b(llm|agentic|conversational|chat) (interfaces?|experiences?|ux|design)\b|\bai[- ](native|powered) (products?|experiences?|interfaces?|features?)\b/i, s.req),   // designing AI experiences, not using AI tools
    gap: 'Designing AI interfaces (LLM, chat or agent experiences)', bridge: 'Your Lab work prototyping with Claude, if it shows real UI for an AI feature' },
  { id: 'domain', cap: 'C+', test: s => inAny(/\b(experience (in|with)|background in|knowledge of)\b[^.]{0,60}\b(enterprise saas|regulated|hipaa|healthcare|health ?tech|legal|payments?|fintech|banking|insurance|benefits)\b/i, s.req),
    gap: 'Domain depth (enterprise SaaS, health, legal, payments or fintech)', bridge: 'E-commerce subscription and checkout work' },
  { id: 'creative', cap: 'D', test: s => {   // the core of the role is creative or brand craft, not product and web
      const c = new Set(), all = [...s.duty, ...s.req].join('\n');
      for (const m of all.matchAll(/\b(art direct\w*|brand (identity|identities|strategy|creative|campaigns?)|conceptual|concepts?\b|campaigns?|print|photography|3d\b|motion|typography|packaging|illustration|editorial|cultural)/gi)) c.add(m[1].toLowerCase().slice(0, 6));
      const p = (all.match(/\b(funnels?|conversion|figma|ux|user experience|product design|prototyp\w*|design systems?|a\/b|usability|web app)/gi) || []).length;
      return c.size >= 3 && p <= 1; },
    gap: 'Art direction, brand or conceptual creative as the core of the role', bridge: 'None honest; your portfolio is conversion-focused product and web work' },
  { id: 'lead', cap: 'C-', test: s => {   // people and creative leadership
      const c = new Set();
      for (const m of [...s.duty, ...s.req].join('\n').matchAll(/\b(mentor\w*|role model|manag\w* (a team of |the )?designers|line manag\w*|direct reports?|careers?( plans?| development| growth| progression)|hiring|recruit\w* designers|resourcing|creative direction|performance reviews?)\b/gi)) c.add(m[1].toLowerCase().slice(0, 5));
      return c.size >= 2; },
    gap: 'Managing designers: careers, hiring, resourcing or creative direction', bridge: 'None formal; you have not managed a design team' },
  { id: 'admin', cap: 'B-', test: s => {   // complex multi-user workflows and admin tools for power users
      const c = new Set();
      for (const m of [...s.duty, ...s.req, ...s.other].join('\n').matchAll(/\b(admin(istrative|istrator)? (tools?|consoles?|panels?|portals?|interfaces?|experiences?)|back[- ]office|power users?|multi[- ](user|role|tenant)|role[- ]based|permissions|complex workflows|enterprise workflows|internal tools?|staff[- ]facing)\b/gi)) c.add(m[1].toLowerCase().slice(0, 5));
      return c.size >= 2; },
    gap: 'Complex multi-user workflows and admin tools for power users', bridge: 'Customer-facing e-commerce flows, not back-office tools' },
  { id: 'citizen', cap: 'C', test: s => inAny(/\b(u\.?s\.? citizen(ship)?|must be a citizen)\b/i, s.req, s.other),
    gap: 'U.S. citizenship requirement', bridge: 'Check eligibility before applying' },
];

// ---------- 3. Grade ----------
export function gradeJob(job) {
  const title = job.title || '', text = job.description || '';
  const s = sections(text), all = [title, ...s.req, ...s.pref, ...s.duty, ...s.other];
  const flags = [], gaps = [], capsHit = [];
  let yearsConflict = null;
  // open over 6 months, or posted again under a new listing: may be a ghost job
  const openDays = job.postedAt ? (Date.now() - new Date(job.postedAt)) / 864e5 : 0;
  if (openDays > 182) flags.push(`Open over ${Math.floor(openDays / 30)} months, possibly a ghost job`);
  else if (job.repostOf) flags.push('Reposted listing, possibly a ghost job');

  // Hard blockers (Skip)
  const loc = job.location || '';
  const setup = job.setup || {};
  const tzLine = setup.type !== 'On-site' ? westernHours(text) : '';
  const clear = clearance(text);
  if (clear === 'obtain') flags.push('Clearance needed later (must be able to obtain one)');
  const excludesNY = /\b(not (open|available) to|exclud\w+|cannot (hire|employ)|except)\b[^.]{0,60}\b(new york|\bny\b)/i.test(text);
  const heavyOnsite = (setup.type === 'On-site' && !setup.guessed) || setup.days >= 4;
  // the apply link should be on the company's own domain, or on a job system under the company's name
  const AGG = /himalayas|weworkremotely|remoterocketship|linkedin|indeed|ziprecruiter|glassdoor|builtin|wellfound|dice\.com|jooble|talent\.com|hiring\.cafe/;
  const ATS_HOST = /greenhouse|lever\.co|ashbyhq|myworkdayjobs|smartrecruiters|workable|rippling|recruitee|applytojob|bamboohr|jobvite|icims|teamtailor|breezy|jazzhr|paylocity|ultipro|adp\.com|taleo|successfactors|oraclecloud/;
  const coWords = (job.company || '').toLowerCase().replace(/\(.*?\)/g, ' $& ').split(/[^a-z0-9]+/).filter(w => w.length >= 4 && !/^(inc|corp|company|group|labs|llc|technologies|digital|media|the|careers|jobs)$/.test(w));
  const coSquash = (job.company || '').toLowerCase().replace(/\(.*?\)|[^a-z0-9]/g, '');
  const link = job.applyUrl || job.url || '';
  const linkUrl = (() => { try { return new URL(link); } catch { return null; } })();
  const host = linkUrl ? linkUrl.hostname.toLowerCase().replace(/^www\./, '') : '';
  const where = linkUrl ? (linkUrl.hostname + linkUrl.pathname).toLowerCase().replace(/[^a-z0-9]/g, '') : '';
  // a job board page is never the company's own, even with the company's name in its path
  const ownsLink = !!where && !AGG.test(host) && ((coSquash.length >= 3 && where.includes(coSquash)) || coWords.some(w => where.includes(w)));
  const domainMismatch = !!host && !ownsLink && (AGG.test(host) || ATS_HOST.test(host) || !!coWords.length);
  const thirdParty = domainMismatch;

  // Pillar 1: funnels and discovery
  const ecom = inAny(/\b(e-?commerce|dtc|direct[- ]to[- ]consumer|checkout|cart|subscription|conversion|retail|shopify|merchandis\w+)\b/i, s.duty, s.req, [title]);
  const designedFlows = inAny(/\b(onboarding|activation|user journeys?|plg|product[- ]led|end[- ]to[- ]end flows?|complete flows|native (ios|android|mobile) flows?)\b/i, s.duty, s.req);
  // "conversion" or "subscription" alone in an app (onboarding, matching, messaging) is product funnel work, not your ad-to-landing-page CRO
  const shop = inAny(/\b(e-?commerce|dtc|direct[- ]to[- ]consumer|checkout|cart|retail|shopify|merchandis\w+|landing pages?|paid (media|ads|traffic))\b/i, s.duty, s.req, [title]);
  const appFunnel = inAny(/\b(onboarding|matching|messaging|in-app|native|ios|android|retention|engagement)\b/i, s.duty, s.req, [title, text]);
  if (ecom && !shop && appFunnel) {
    var p1 = designedFlows ? 5.3 : 5.8;
    var p1note = 'App funnels (onboarding, discovery, messaging), not your ad-to-landing-page and templated funnels';
  } else {
  var p1 = ecom ? 8 : 6; if (designedFlows) p1 -= ecom ? 1 : 1.5;
  var p1note = ecom ? (designedFlows ? 'Conversion work, plus designed flows beyond your templated funnels' : 'E-commerce or conversion work, your strongest area') : designedFlows ? 'Designed onboarding or activation flows, not your templated funnels' : 'Funnel work not central';
  }
  // marketplace, reservation or licensing workflows are designed product flows, not your conversion funnels
  if (countIn(/\b(workflows?|reservations?|licens\w+|marketplaces?|bookings?|admin\w*)\b/i, s.duty, s.req) >= 2) { p1 = Math.min(p1, 5.8); p1note = `${/\b(buyers?|sellers?|two-sided|merchants? and (shoppers|customers))\b/i.test(text) && /\b(sellers?|vendors?|merchants?|hosts?|makers?|creators?)\b/i.test(text) ? 'Marketplace' : 'Transaction'} and workflow design, flows you have in part; not conversion funnels`; }
  if (!inAny(/\b(web|websites?|e-?commerce|online store|landing pages?|checkout|conversion|funnels?|digital|apps?|ui|ux|product pages?|email|onboarding|user flows?)\b/i, s.duty, s.req, [title])) { p1 = Math.min(p1, 3); p1note = 'Not web, e-commerce or conversion work'; }
  else if (!/\b(funnels?|conversion|checkout|e-?commerce|marketplaces?|reservations?|bookings?|transactions?|workflows?|onboarding|activation|user journeys?|user flows?|a\/b|experiment\w*|growth)\b/i.test(text)) { p1 = 5; p1note = 'Not a factor: the posting never mentions funnels, flows or conversion'; }

  // Pillar 2: experimentation and CRO
  const tests = inAny(/\b(a\/b|experiment\w*|split test\w*|hypothes\w+|cro|conversion rate)\b/i, s.duty, s.req, [title]);
  const scale = inAny(/\b(statsig|eppo|high[- ](volume|velocity)|at scale|hundreds of (tests|experiments)|data scien\w+|causal)\b/i, s.duty, s.req);
  const data = inAny(/\b(analytics|amplitude|mixpanel|ga4|google analytics|looker|metrics|data[- ](driven|informed))\b/i, s.duty, s.req);
  const testMentions = countIn(/\b(a\/b|experiment\w*|split test\w*|hypothes\w+|cro|conversion rate)\b/i, s.duty, s.req, [title]);
  const testsCentral = tests && (inAny(/\b(a\/b|experiment\w*|split test\w*|cro|conversion rate)\b/i, s.req) || testMentions >= 2);
  let p2 = tests ? (!testsCentral ? 5 : scale ? 6 : 8) : 5;   // silence or a passing mention is neutral, not a failure
  const p2note = tests && !testsCentral ? 'Mentioned once in passing, not central to the role' : tests ? (scale ? 'Experimentation at a larger scale than yours' : 'A/B testing and conversion, matches your record') : data ? 'Not a factor: analytics comfort, no testing asked for' : 'Not a factor: the posting never mentions testing';

  // Pillar 3: design systems and craft
  const capOn = id => CAPS.find(c => c.id === id).test({ ...s, req: s.req.filter(l => { const r = rate(l); return !r || r.status === 'Missing' || r.status === 'Unclear'; }), duty: [], other: [] });   // only from unmet qualifications
  let p3 = 7; const p3notes = [];
  if (capOn('system')) { p3 = 5; p3notes.push('Asks you to own or build a system, tokens or libraries'); }
  if (capOn('motion')) { p3 = Math.min(p3, 4.5); p3notes.push('Motion, video or brand craft required'); }
  if (capOn('creative')) { p3 = Math.min(p3, 2.5); p3notes.push('Art direction and brand craft, not product UI'); }
  else if (!/\b(figma|design systems?|component librar\w+|ui kits?|sketch)\b/i.test(text)) { p3 = Math.min(p3, 5); p3notes.push('Not a factor: Figma and design systems never mentioned'); }
  const p3note = p3notes.join('; ') || 'Figma and visual craft at your level';

  // Level fit
  const NUM = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 }, num = x => NUM[x.toLowerCase()] ?? +x;
  const yrs = [...[...s.req, title].join('\n').matchAll(/\b(\d{1,2}|two|three|four|five|six|seven|eight)(?:\s*(?:-|–|to)\s*(\d{1,2}|three|four|five|six|seven|eight|ten))?\+?\s*(?:or more\s*)?(?:years|yrs)\b([^.\n]{0,60})/gi)]
    .map(m => ({ n: num(m[1]), txt: m[2] ? `${num(m[1])} to ${num(m[2])} yrs` : `${num(m[1])}+ yrs`, ctx: m[3] }));
  const req = yrs.length ? yrs.reduce((a, b) => (b.n > a.n ? b : a)) : null;
  const yearsLine = req ? (s.req.find(l => /\b(years|yrs)\b/i.test(l) && l.includes(String(req.n))) || s.req.find(l => /\b(years|yrs)\b/i.test(l)) || '').replace(/^[•\-*–·]\s*/, '') : '';
  // a conflict is two different figures for the same thing, like "5+ years of product design" and "3-5 years of product design"
  const byWhat = {};
  for (const m of text.matchAll(/\b(\d{1,2})(?:\s*(?:-|–|to)\s*(\d{1,2}))?\+?\s*(?:or more\s*)?(?:years|yrs)(?:'|’)?\s+(?:of\s+)?(?:relevant\s+|professional\s+|hands-on\s+)?((?:[a-z/]+\s+){0,2}[a-z/]+)/gi)) {
    const what = m[3].toLowerCase().replace(/\s+experience$/, '').replace(/^experience( in| as| with)?\s*/, '') || 'experience';
    (byWhat[what] = byWhat[what] || new Set()).add(m[2] ? `${m[1]} to ${m[2]}` : `${m[1]}+`);
  }
  const clash = Object.entries(byWhat).find(([, v]) => v.size > 1);
  yearsConflict = clash ? [...clash[1]].map(v => `${v} years of ${clash[0]}`) : null;
  const abroad = /\b(malaysia|singapore|united kingdom|\buk\b|london|india|philippines|canada|toronto|germany|berlin|netherlands|amsterdam|australia|sydney|poland|spain|portugal|brazil|mexico|argentina|ukraine|pakistan|vietnam|indonesia|japan|israel|ireland|dublin|france|paris|nigeria|kenya|egypt|uae|dubai)\b/i;
  if ((abroad.test(job.location || '') && !/\b(us|usa|united states|remote, us)\b/i.test(job.location || '')) || /\bheadquartered in\s+[^.]{0,40}\b(malaysia|singapore|united kingdom|london|india|philippines|canada|germany|netherlands|australia|poland|spain|portugal|brazil|mexico|israel|ireland|france)\b/i.test(text)) flags.push('HQ outside the US. Confirm US presence, hours and pay currency');
  if (s.incomplete) flags.push('Parse incomplete: a requirements section was found but nothing was read from it. Check the posting');
  if (yearsConflict) flags.push(`The posting gives two different figures: ${yearsConflict.join(' and ')}. Ask which one is real`);
  const aboveTitle = /\b(staff|lead|principal|senior ii|sr\.? ii|director|head of|manager)\b/i.test(title);
  const consultRank = /\b(senior|sr\.?) associate\b/i.test(title);   // a mid-level consulting rank, not a senior design title
  const seniorProduct = !consultRank && /\b(senior|sr\.?)\b/i.test(title) && /\bproduct designer\b/i.test(title);
  // the discipline the role actually is: brand, marketing, motion or video work is not product design
  const otherDiscipline = /\b(brand|marketing|creative|motion|video|graphic|visual|content|social)\b/i.test(title) && !/\b(product designer|ux|ui|user experience|interaction)\b/i.test(title)
    ? (/\blaunch/i.test(title + text.slice(0, 1500)) ? 'launch creative' : /\bmotion|video\b/i.test(title) ? 'motion and video' : /\bmarketing|growth\b/i.test(title) ? 'marketing design' : 'brand design') : null;
  const titleCore = title.split(/[,(|–-]/)[0].trim();
  let lv = 8, lvnote;
  if (capOn('lead')) { lv = 4; lvnote = 'Manages designers, resourcing or creative direction; you have not led a design team'; }
  else if (aboveTitle) { lv = 4; lvnote = 'Title is above your real level'; }
  else if (seniorProduct) { lv = 5.5; lvnote = `${titleCore}: above the regular Product Designer level you target`; }
  else if (otherDiscipline && /\b(senior|sr\.?)\b/i.test(title)) { lv = 6.5; lvnote = `${titleCore}: ${otherDiscipline}, not product design`; }
  // a broad list ("product design, UX/UI, digital...") counts your web and UX years
  else if (req && DOMAIN_RE.test(yearsLine || '')) { lv = 2.5; lvnote = `Different discipline: "${yearsLine.slice(0, 80)}"`; }
  // years are compared by scope, not title: you have 10+ years of design work
  else if (req) { const hi = +(req.txt.match(/to (\d+)/) || [])[1] || req.n;
    lv = req.n > YOUR_YEARS ? 6.5 : 8;
    lvnote = `${yearsLine ? `"${yearsLine.length > 80 ? yearsLine.slice(0, 77).replace(/\s+\S*$/, '') + '…' : yearsLine}": ` : `Asks for ${req.txt}, `}${req.n > YOUR_YEARS ? 'more than your 10+' : hi < YOUR_YEARS - 2 ? 'below your scope' : 'matches your scope'}${/\b(senior|lead) designers\b/i.test(text) ? '; you would work alongside senior and lead designers' : ''}`; }
  else { lv = 6.5; lvnote = 'Level not stated; read the scope'; }

  // Team (explicit only)
  const solo = /\b(first|founding|only|sole|solo)\s+(product\s+)?designer\b/i.test(text);
  const designers = /\b(designers|ux team|ux\/ui team|ui\/ux team|user experience team|product design team|design directors|junior designers|design team|team of designers|other designers|fellow designers|designers? on (the|our) team|(two|three|four|five|several|\d+) (other )?(product )?designers|design org(anization)?)\b/i.test(text);
  const leader = /\b(design (lead|leader|manager|director)s?|head of design|vp,? (of )?design)\b/i.test(text);
  const team = designers || leader;
  const nonDesign = /\breport(s|ing)? (to|into) (the )?(co-?ceos?|ceo|cto|head of product|vp,? product|founders?)\b/i.test(text) && !team;
  // a named cross-functional team: designers work with developers, architects, PMs or data people
  const ROLES = [['developers', /\b(developers?|engineers?|engineering)\b/i], ['architects', /\barchitects?\b/i], ['product managers', /\bproduct (managers?|owners?)\b/i], ['data people', /\bdata (scientists?|resources|analysts?|engineers?)\b/i], ['project managers', /\bproject managers?\b/i], ['resource managers', /\bresource managers?\b/i]];
  const xfnRoles = /\b(partner|collaborat|work(s|ing)? (closely )?with|alongside)\w*/i.test(text) ? ROLES.filter(([, r]) => r.test(text)).map(([n]) => n) : [];
  const list = xfnRoles.length > 2 ? xfnRoles.slice(0, -1).join(', ') + ' and ' + xfnRoles.at(-1) : xfnRoles.join(' and ');
  const xfn = !solo && !team && xfnRoles.length >= 2, pod = xfnRoles.length >= 2;
  const tm = solo ? 3 : designers ? 8 : leader ? (pod ? 7.5 : 7) : xfn ? 6 : nonDesign ? 5 : null;
  const tmnote = solo ? 'Looks like the only designer' : designers ? 'Names a team of designers' : leader ? `Design leader named${pod ? `, cross-functional pod with ${list}` : ''}; no other designers named` : xfn ? `Cross-functional team with ${list}; no other designers named` : nonDesign ? 'Reports into product or leadership; no design team named' : 'Not stated';
  if (solo) flags.push('Solo designer');
  if (nonDesign) flags.push('No design leader named');

  // Pay: expected landing point, lower to middle of the band
  const p = job.pay?.picked;
  const hybridish = setup.type === 'Hybrid' || setup.type === 'On-site';
  let pay = null, paynote = 'Not listed, check the original posting', landing = null;
  if (p) {
    const per = p.period || (p.hourly ? 'hour' : 'year'), yr = v => v * ({ hour: 2080, month: 12, week: 52, year: 1 }[per]);
    const lo = yr(p.min), hi = yr(p.max), gapsLower = 0.35;
    landing = Math.round((lo + (hi - lo) * gapsLower) / 1000) * 1000;
    if (hi / lo > 2) flags.push(`Pay band over 2x wide (${job.pay.summary}), a sign the level is undefined`);
    else if (hi / lo > 1.4) flags.push('Wide pay band');
    if (hi < 60000) {   // under $60K a year, however it's quoted: an F, and the grade is capped at D
      pay = 0; paynote = `${job.pay.summary}, about $${Math.round(lo / 1000)}K${hi !== lo ? `–$${Math.round(hi / 1000)}K` : ''} a year, far under your range`;
      capsHit.push({ cap: 'D', why: `Pay of ${job.pay.summary} is under $60K a year`, noStack: true });
    } else if (p.hourly) {   // hourly pay usually means contract: judge it against your $60 to $70/hr contract range
      const rate = p.min + (p.max - p.min) * gapsLower;
      pay = rate >= 70 ? 8 : rate >= 60 ? 6.5 : rate >= 50 ? 4 : 2;
      paynote = `$${Math.round(rate)}/hr, likely contract or no benefits; your contract range is $60 to $70/hr`;
      flags.push('Hourly pay, likely contract');
    } else {
      const [floor, ideal] = hybridish ? [115000, 125000] : [105000, 115000];
      pay = landing >= ideal + 15000 ? 9 : landing >= ideal ? 8 : landing >= floor ? 6.5 : landing >= floor - 10000 ? 4.5 : 2.5;
      paynote = `Likely landing near $${Math.round(landing / 1000)}K (${job.pay.summary}${per === 'month' || per === 'week' ? `, about $${Math.round(lo / 1000)}K–$${Math.round(hi / 1000)}K a year` : ''}); your ${hybridish ? 'hybrid target is $125K' : 'remote ideal is $115K'}`;
    }
  } else flags.push('No pay listed');

  // Schedule
  const travel = /\b(travel|on[- ]?site (weeks|visits)|offsites?|team weeks|quarterly (planning|trips))\b/i.test(text) && !/no travel/i.test(text);
  const intensity = /\b(high[- ]intensity|whatever it takes|fast[- ]paced and demanding|hustle|grind|long hours|work hard,? play hard)\b/i.test(text);
  let sch = setup.type === 'Remote' ? 9 : setup.type === 'Hybrid' ? (setup.days == null ? 6.5 : setup.days <= 2 ? 8.5 : setup.days === 3 ? 7 : 3) : setup.type === 'On-site' ? (setup.guessed ? 5 : 2.5) : 6;
  let schnote = setup.type === 'Hybrid' && setup.days == null ? 'Hybrid, days not stated. Ask the recruiter' : (setup.summary || 'Not stated');
  if (tzLine) { sch = Math.min(sch, 3); schnote += `, ${tzLine.length > 90 ? 'asks for Central or Pacific hours' : tzLine}`; }
  const oftenTravel = /\b(travel (is )?required|required to travel|must (be able to )?travel|frequent travel|travel frequently|travel (monthly|weekly)|(monthly|weekly) travel|travel (up to|about|approximately) \d{1,3}\s*%|\d{1,3}\s*% (of the time )?travel)\b/i.test(text);
  if (oftenTravel) { sch -= 1.5; schnote += ', frequent travel'; flags.push('Frequent travel'); }
  else if (travel && /\b(gather\w*|offsites?|off-sites?|retreats?|summits?|meetups?|team weeks)\b/i.test(text)) schnote += ', a few on-site gatherings';
  if (intensity) { sch -= 0.5; flags.push('High-intensity culture language'); }

  // Weighted score (section 4): funnels 20, experimentation 20, craft 15, scope and team 15, comp and location 30
  const scope = tm == null ? lv : (lv + tm) / 2;
  const comp = pay == null ? (sch + 5) / 2 : (pay * 2 + sch) / 3;
  const weighted = p1 * .2 + p2 * .2 + p3 * .15 + scope * .15 + comp * .3;
  let letter = toLetter(weighted);
  // An A needs preferred items met too, which an automated read can't confirm
  letter = lower(letter, 'B+');

  // Caps
  const quoteFor = test => { for (const l of s.req) { const one = { req: [l], duty: [], pref: [], other: [], met: [] }; try { if (test(one)) return l.replace(/^[•\-*–·]\s*/, ''); } catch {} } return ''; };
  const q = l => (l = (l || '').replace(/^[•\-*–·]\s*/, '')) ? ` ("${l.length > 90 ? l.slice(0, 87).replace(/\s+\S*$/, '') + '…' : l}")` : '';
  const qual = { ...s, req: s.req.filter(l => { const r = rate(l); return !r || r.status === 'Missing' || r.status === 'Unclear'; }), duty: [], other: [] };   // a requirement you meet or partly meet can't cap   // responsibilities are not requirements: caps come from the qualifications only
  for (const c of CAPS) if (c.test(qual)) { const cap = typeof c.cap === 'function' ? c.cap(s) : c.cap; capsHit.push({ cap, why: c.gap + q(quoteFor(c.test)) }); gaps.push({ gap: c.gap, bridge: c.bridge }); }
  if (aboveTitle || seniorProduct) capsHit.push({ cap: 'B-', why: `Title says ${(title.match(/\b(senior|sr\.?|staff|lead|principal|director|head of|manager)\b/i) || ['senior'])[0].replace(/^\w/, c => c.toUpperCase())}${req && req.n > YOUR_YEARS ? ` and asks for ${req.txt}` : ''}` });
  if (otherDiscipline) capsHit.push({ cap: 'C+', why: `Core work is ${otherDiscipline}, a different discipline from product design`, noStack: true });

  // Step 2: score from the requirement check
  const reqs = checkRequirements(s);
  const missing = reqs.filter(x => x.kind === 'Required' && x.status === 'Missing');
  const missingLabels = [...new Set(missing.map(x => x.label))];
  // the core of the role: named in the title, or in at least 40% of the duties (2 or more)
  // the role's core discipline is one you lack: what the title names, or what most of the duties belong to
  const CORE = /^(Technical documentation|Infrastructure|Native iOS|3D, game, motion|Writing production)/;
  const coreHit = PROFILE.filter(([st, label]) => st === 'Missing' && CORE.test(label)).find(([, , re]) => re.test(title) || (s.duty.length >= 2 && countIn(re, s.duty) > s.duty.length / 2));
  const domTitle = DOMAIN_RE.test(title), domYears = s.req.find(l => /\b\d{1,2}\+?\s*(years|yrs)\b/i.test(l) && DOMAIN_RE.test(l));
  if (domTitle || domYears) {
    const name = domainWords(title + ' ' + (domYears || '')) || 'physical product design';
    const toolsToo = s.req.some(l => DOMAIN_RE.test(l) && /\b(portfolio|illustrator|photoshop|cad|clo ?3d|browzwear|gerber|optitex|lectra|tech packs?)\b/i.test(l));
    capsHit.push({ cap: toolsToo ? 'F' : 'D', why: `Different discipline: ${name}`, noStack: true });
  }
  if (coreHit) capsHit.push({ cap: 'D+', why: `The core of the role is ${coreHit[1].replace(/^([A-Z])(?=[a-z])/, c => c.toLowerCase())}, which you don't have${q(coreHit[2].test(title) ? title : s.duty.find(l => coreHit[2].test(l)))}`, noStack: true });
  if (missing.length >= 2) capsHit.push({ cap: 'C-', why: `${missing.length} required items missing${q(missing[0].text.replace(/^[•\-*–·]\s*/, ''))}`, noStack: true });
  if (coreHit && !gaps.some(g => coreHit[2].test(g.gap))) gaps.unshift({ gap: coreHit[1] + ' as the core of the role', bridge: coreHit[3] || '' });
  for (const x of reqs.filter(x => x.kind === 'Duty' && x.own)) { const gap = /^Not clearly/.test(x.label) ? x.text.replace(/^[•\-*–·]\s*/, '').slice(0, 80) : concept(x.label); if (!gaps.some(g => g.gap === gap)) gaps.push({ gap, bridge: x.bridge }); }
  for (const m of missing) { const pr = PROFILE.find(x => concept(m.label).startsWith(x[1])); if (!gaps.some(g => (pr && pr[2].test(g.gap)) || g.gap === concept(m.label))) gaps.push({ gap: concept(m.label), bridge: m.bridge }); }
  if (capsHit.length) {
    const stackable = capsHit.filter(c => !c.noStack);
    let cap = stackable.reduce((a, c) => lower(a, c.cap), 'A');
    if (stackable.length >= 2 && cap !== 'D') cap = step(cap);   // D is the floor: a capped role is a Skip, not an F
    cap = capsHit.filter(c => c.noStack).reduce((a, c) => lower(a, c.cap), cap);
    letter = lower(letter, cap);
  }
  if (req && req.n > YOUR_YEARS) gaps.push({ gap: `${req.txt.replace('yrs', 'years')} of experience`, bridge: '10+ years across e-commerce and web' });
  if (/\b(wcag|section 508|accessibility (standards|guidelines))\b/i.test([...s.req, ...s.duty].join('\n'))) gaps.push({ gap: 'Working knowledge of WCAG accessibility standards', bridge: 'WCAG-checked color palette in First 50 (Lab)' });
  if (designedFlows && !ecom) gaps.push({ gap: 'Designed onboarding, activation or journey flows', bridge: 'Magento to Shopify overhaul, +33.3% conversion (an agency led the UX)' });
  if (tests && scale) gaps.push({ gap: 'Experimentation at high volume', bridge: 'Growth+ funnel tests, 2.23% CVR (small sample, directional)' });

  // Hard blockers
  let blocker = '';
  if (clear === 'active') blocker = 'Requires an active security clearance';
  else if (excludesNY) blocker = 'Excludes New York hires';
  else if (tzLine) blocker = 'Wants Central or Pacific hours, not Eastern';
  else if (heavyOnsite && !(p && (p.hourly ? p.max * 2080 : p.max) >= 160000)) blocker = `${setup.days ? setup.days + ' days' : 'Fully'} onsite without exceptional pay`;
  else if (thirdParty) flags.push(`Apply link goes to ${host}, not ${job.company || 'the company'}'s own site. Check their careers page`);
  if (blocker) letter = lower(letter, 'D');

  const roleCrit = [
    { name: 'Funnels and discovery', v: p1, note: p1note },
    { name: 'Experimentation and CRO', v: p2, note: p2note },
    { name: 'Design systems and craft', v: p3, note: p3note },
    { name: 'Level fit', v: lv, note: lvnote },
  ].map(x => ({ ...x, grade: toLetter(x.v) }));
  const lifeCrit = [
    { name: 'Pay', v: pay, note: paynote },
    { name: 'Schedule', v: sch, note: schnote },
    { name: 'Team', v: tm, note: tmnote },
  ].map(x => ({ ...x, grade: x.v == null ? '?' : toLetter(x.v) }));
  const avg = l => { const v = l.map(x => x.v).filter(v => v != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const lifeAvg = avg(lifeCrit);

  // domain gaps read as one line naming the domains
  const dom = gaps.filter(g => /^(Domain not in your profile|Different discipline)/.test(g.gap));
  if (dom.length > 1) { const words = [...new Set(dom.flatMap(g => g.gap.replace(/^[^:]*:\s*/, '').replace(/^\d+\+? years of /, '').split(/,\s*/)))].slice(0, 5); const at = gaps.indexOf(dom[0]); for (const g of dom) gaps.splice(gaps.indexOf(g), 1); gaps.splice(at, 0, { gap: `Domain not in your profile: ${words.join(', ')}`, bridge: dom[0].bridge }); }
  // a requirement you meet can't be a gap
  const metText = reqs.filter(x => x.status === 'Met').map(x => x.text.toLowerCase()).join('\n');
  for (let i = gaps.length - 1; i >= 0; i--) { const words = gaps[i].gap.toLowerCase().match(/[a-z]{5,}/g) || []; if (words.length && words.filter(w => metText.includes(w)).length / words.length > 0.6) gaps.splice(i, 1); }
  // never leave gaps empty when a pillar scores C or lower
  if (!gaps.length) {
    for (const x of reqs.filter(x => x.kind === 'Required' && x.status === 'Partial' && x.bridge)) if (!gaps.some(g => g.gap === concept(x.label))) gaps.push({ gap: concept(x.label), bridge: x.bridge });
    for (const x of reqs.filter(x => x.kind === 'Required' && (x.status === 'Partial' || x.status === 'Missing') && !x.bridge).slice(0, 3)) { const gap = /^Not clearly/.test(x.label) ? x.text.replace(/^[•\-*–·]\s*/, '').slice(0, 80) : concept(x.label); if (!gaps.some(g => g.gap === gap)) gaps.push({ gap, bridge: '' }); }
    // only when no requirement is Partial or Missing do low pillars stand in as gaps
    if (!gaps.length) for (const x of roleCrit.filter(x => x.v != null && x.v < 5 && !/^Not a factor/.test(x.note))) if (gaps.length < 4) gaps.push({ gap: `${x.name}: ${x.note}`, bridge: 'Name your closest real example in the cover note' });
  }
  const r = RANK.indexOf(letter);
  const verdict = blocker || r <= RANK.indexOf('D+') ? 'Skip'
    : r >= RANK.indexOf('B-') && (lifeAvg ?? 0) >= 7 && pay != null && missing.length < 2 && !coreHit ? 'Apply + Humans'
    : r >= RANK.indexOf('B-') ? 'Worth a call'
    : 'Apply only';
  const capLine = capsHit.length ? `Capped at ${letter}: ${capsHit.map(c => (/^[A-Z][a-z]/.test(c.why) ? c.why.charAt(0).toLowerCase() + c.why.slice(1) : c.why)).filter((v, i, a) => a.indexOf(v) === i).slice(0, 3).join('; ')}` : '';
  const why = blocker || (verdict === 'Apply + Humans' ? 'Real fit and the life side works'
    : verdict === 'Worth a call' ? (pay == null ? 'Promising, but pay or setup needs a conversation' : 'Promising, with a gap worth talking through')
    : verdict === 'Apply only' ? 'Long shot, low-effort application' : 'Not a fit');

  const resume = /\b(product\b[\w\s&]{0,20}\bdesign\w*|ux|ui|user experience|interaction)\b/i.test(title) && !otherDiscipline ? 'Product Designer' : 'Senior Designer';   // brand, marketing, digital and web titles get Senior Designer
  const outreach = verdict === 'Apply + Humans' ? (r >= RANK.indexOf('B+') ? 'Apply, then message one recruiter and one design or product leader. Stagger notes by a day.' : 'Apply, then message one design or product leader, plus a recruiter if easy.')
    : verdict === 'Worth a call' ? 'Apply, then one note to a design or product leader to ask about the open questions.'
    // a near miss on letter, but the level is right and the setup works: one short note is cheap
    : verdict === 'Apply only' && r >= RANK.indexOf('C+') && lv >= 6.5 && setup.type === 'Remote' ? 'Apply, then one short note to the design leader. Level and setup fit, so it is worth one message.'
    : 'Skip outreach.';
  const seniorUX = !consultRank && /\b(senior|sr\.?)\b/i.test(title) && /\b(ux|user experience)\b/i.test(title);
  const aboveLevel = aboveTitle || seniorProduct || seniorUX;
  let salary = landing && p && !p.hourly ? Math.max(p.min, Math.min(p.max, Math.max(landing, hybridish ? 125000 : 115000))) : '';
  // a role above your level: stay in the lower half of the band, never the midpoint
  if (salary && (missing.length >= 2 || coreHit)) salary = Math.min(salary, Math.max(p.min, Math.round((p.min + (p.max - p.min) * 0.2) / 1000) * 1000));   // underqualified: low end
  else if (salary && aboveLevel) salary = Math.min(salary, Math.round((p.min + (p.max - p.min) * 0.4) / 1000) * 1000);   // above your level: lower half
  salary = salary ? String(salary) : '';

  return {
    overall: letter, verdict, why, capLine, traits: s.traits || [], reqs, screens: s.screen || [], dutyCount: s.duty.length - (s.reqFromDuties ? s.req.length : 0),
    roleGrade: toLetter(avg(roleCrit)), lifeGrade: lifeAvg == null ? '?' : toLetter(lifeAvg),
    // a different-discipline skip shows no resume, outreach or salary
    ...(capsHit.some(c => /^Different discipline/.test(c.why)) ? { resume: '', outreach: '', salary: '' } : { resume, outreach, salary }),
    role: roleCrit, life: lifeCrit, gaps, flags: [...new Set(flags)],
    weighted: Math.round(weighted * 10) / 10,
  };
}
