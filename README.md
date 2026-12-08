# First 50

A personal job radar and tracker. Every 15 minutes it checks company job boards on Greenhouse, Lever, Ashby, Workday, SmartRecruiters, Workable, Rippling and Recruitee, plus the free Himalayas and We Work Remotely feeds every hour, plus Remote Rocketship if you ever get their paid API (off by default). It records when it first sees each job, scores the job against your two tracks, blocks crypto, and pings your phone when a strong match appears. Your kanban board is a web page you own, with no monthly fee.

## How it works

- `poll.mjs` checks every board in `companies.json` and keeps its own first-seen time for each job ID. That avoids the repost problem, because a reposted job keeps its old ID.
- `score.mjs` holds the rules:
  - **Product track:** Product Designer, Product Designer II, UX/UI Designer. "Senior" next to "Product" is excluded.
  - **Digital track:** Senior Designer, Senior Digital, Web, E-commerce or Visual Designer.
  - **Stretch:** Senior UX Designer.
  - **Points added for:** remote, NYC area, e-commerce, growth/CRO, design systems.
  - **Points removed for:** 4 to 5 days onsite, onsite outside NYC, remote outside the US.
  - **Blocked:** crypto, blockchain, web3, DeFi, NFTs and stablecoins.
- `docs/extract.js` reads each description for work setup (Remote, Hybrid with days in office and which days, On-site), salary ranges with zone or city labels (it picks NYC or Zone 1 when there are several), and the apply link.
- `docs/grade.js` grades each job against your pillars (funnels and discovery, experimentation and CRO, design systems and craft, level fit) plus life fit (pay vs your floors, office days, design team), ending in Apply, Worth a call or Skip. Pay floors and word lists are at the top.
- `docs/index.html` is the board: New and Seen feeds (opening a job moves it to Seen), Starred, a details sheet with Apply, and a kanban (Applied, Interviewing, Rejected, Follow up, Ghosted). Your board data stays in your browser, so the public repo only holds public job posts.

## Setup (about 15 minutes, all free)

1. Create a **public** GitHub repo (Actions are free and unlimited for public repos) and upload this folder.
2. Go to **Settings → Pages**. Set Source to "Deploy from a branch", choose the `main` branch and the `/docs` folder. Your board will live at `https://<you>.github.io/<repo>/`.
3. Go to **Settings → Actions → General → Workflow permissions** and choose "Read and write".
4. For phone alerts, install the free **ntfy** app and subscribe to a long random topic name, like `first50-alido-x7k2q9`. In the repo, go to **Settings → Secrets → Actions** and add `NTFY_TOPIC` with that name.
5. Go to **Actions → Check job boards → Run workflow** to do the first run. The first run records what's already posted without alerting you. After that, only new jobs show up as fresh.
6. On your phone, open the board link and choose "Add to Home Screen."

## Tuning

- **Add companies:** put the board name in `companies.json`. The board name is the word after `boards.greenhouse.io/`, `jobs.lever.co/` or `jobs.ashbyhq.com/`. Boards that fail (wrong name) are listed in the Action's log.
- **Adjust thresholds:** `MIN_SCORE` (what reaches the feed) and `ALERT_SCORE` (what pings your phone) are at the top of `poll.mjs`.
- **Change keywords:** edit the word lists in `score.mjs`.
- **Run it locally:** run `node poll.mjs` (Node 20+, nothing to install), then open the `docs` folder in any local server.

## Notes

- GitHub's scheduler can run a few minutes late at busy times. Expect matches within 15 to 30 minutes of posting.
- Jobvite, Oracle Cloud, Avature, Pinpoint and JazzHR (applytojob) aren't read yet. The harvest tool lists them when it sees them, so you can tell which are worth adding next.

## Board features

- **Follow-ups:** set a date on any applied job and it moves to Follow up on that day. Applying never sets a date on its own. Checking "Reached out on LinkedIn" sets one 2 days out (if there isn't one yet), and you can set or change any date by hand. When it's due, "Done, again in 2 days" or "Done, no more" logs it and puts the job back in Applied. Each follow-up also has an Add to Google Calendar link for a real phone reminder.
- **Ghosted suggestions:** jobs in Applied or Follow up with no activity for 14 days show up in a banner. Review selects them all so you can move them to Ghosted in one go.
- **Batch moves:** Select jobs, tap cards (or Select all per column), pick a column, Move.
- `FOLLOW_DAYS` and `GHOST_DAYS` near the top of the script in `docs/index.html` change the 2-day and 14-day defaults.

## Sources and growing the list

First 50 goes to the same company job systems the job sites pull from. That's faster than any of them, and it lets the app spot reposts.

- **Grow the list from any site:** copy job links from Remote Rocketship, UX Jobs, a newsletter or anywhere else into `links.txt`, then run `node harvest.mjs links.txt` to see the new companies, and `node harvest.mjs links.txt --write` to add them. It also lists careers pages on custom domains (find the board name there) and job systems not supported yet.
- **Remote Rocketship (optional, paid):** add your API key as a GitHub secret named `REMOTE_ROCKETSHIP_KEY`. Jobs it returns that First 50 already found at the source are skipped. The first run's log prints the field names it received. If any field shows up blank in the app, those names are what to match in `poll.mjs`.
- **Free feeds:** Himalayas (remote, US) and We Work Remotely (design category, US or anywhere) are checked hourly, since both cache for about an hour. When the same job is also on the company's own board, the board version wins. Himalayas asks that jobs link back to them, which the details view does.
- **Sites with no free feed** (Indeed, Wellfound, NoDesk, Hirebase's free tier, TeamWork Online, Hitmarker, We Love Product, Haystack, UI/UX Jobs Board, Hard Problems) only offer email alerts. Their value here is discovering companies: run their job links through the harvest tool.
- **Rippling:** its board list only has titles and locations, so First 50 fetches each matching job's description separately (from ats.rippling.com/api/v2, then Rippling's platform API, then the job page itself). Some Rippling jobs don't include a posted date.
- **Reposts:** a new job ID with the same company, title and first location as one seen in the last 60 days is tagged Reposted and never sends an alert. Reposts are hidden by default; turn on "Show reposted jobs" in Settings (gear icon) to see them, with the date the role first appeared.
- **Brian's Job Search style discovery:** that site builds web searches over job systems. The same trick works for growing your list: search `site:job-boards.greenhouse.io "product designer"` (or jobs.ashbyhq.com, jobs.lever.co, ats.rippling.com, myworkdayjobs.com), copy the result links into `links.txt`, and run the harvest tool.
