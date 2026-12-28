# Self-host Account Brief by Scabera

One process serves the UI, API and a private SQLite workspace for one owner. Use a trusted machine. The [license](../LICENSE) permits private, personal, noncommercial use only. Contact [reda@scabera.com](mailto:reda@scabera.com) before business use, including trials, or to discuss integration and deployment services.

## Run locally

Choose **one** installation. Both use [http://127.0.0.1:3483/](http://127.0.0.1:3483/) by default.

### Node

Run `node --version`. Use a current [Node.js 24](https://nodejs.org/en/download) release, at least 24.2 for [the module entry point](https://nodejs.org/api/esm.html#importmetamain). There are no npm dependencies.

```sh
node server.mjs
```

Read the one-time code from `data/setup-code` on first launch. Startup is silent. Keep the code file private. Stop the process with Ctrl+C. To use a different local port or private data directory, set `AG_PORT` or `AG_DATA_DIR` before launch. Keep the data directory outside `public/` and retain the default loopback host.

### Docker

Start Docker with Linux containers and Compose v2 or newer. The first build needs access to the pinned Node base image. From the directory containing `compose.yaml`, run

```sh
docker compose up --build
```

In a second terminal in the same directory, run `docker compose ps`. Once the app is healthy, read the code privately.

```sh
docker compose exec app cat /state/private/setup-code
```

The non-root container writes only to the project’s [named volume](https://docs.docker.com/engine/storage/volumes/), mounted at `/state`. The app publishes port 3483 on the host’s loopback interface. Keep both sides of the port mapping at 3483. Stop the app with `docker compose stop` and resume with `docker compose start`. Avoid volume deletion or pruning.

### First sign-in

[Create your account](media/setup.png) with the code, your email and a password of 12 to 256 characters. Save your password in a password manager. The code is retired after account creation. There is no email reset service. Sessions expire after 12 hours or a server restart. If setup appears unexpectedly, check the installation directory or volume before creating an account.

### Reset the owner password

Use a private, interactive terminal on the host. From the installation directory, run the command for your existing workspace.

| Installation | Command |
| --- | --- |
| Running Docker Compose app | `docker compose exec app node server.mjs --recover-owner` |
| Node.js | `node server.mjs --recover-owner` |

Use the same Compose project or `AG_DATA_DIR` as the app. If Node reads that path from `.env`, use `node --env-file=.env server.mjs --recover-owner`.

Enter the owner email, then enter your new password twice. Use 12 to 256 characters. The terminal hides all three entries. Never put passwords in a command, file or environment variable. A successful reset signs out all existing sessions and keeps your workspace. It cannot create an owner. If no owner is found, check the data location before starting setup.

Anyone with access to the private database can reset the password. Protect host access and backups.

## Models and credentials

After you [describe your product](media/onboarding-offer.png) and add companies, [choose a model](media/model-choice.png). **No model** displays original highlights. There is no automatic cloud fallback.

**Local Ollama.** Start [Ollama](https://ollama.com/download) on the host with a downloaded text model that supports structured responses. Choose **Local model**, refresh the list and test your selection. Account Brief does not download weights. The native default is `http://127.0.0.1:11434`. Docker uses `http://host.docker.internal:11434` through the [host gateway](https://docs.docker.com/compose/how-tos/networking/). A loopback-only Ollama service may be unreachable from a container. In that case run Account Brief natively alongside Ollama. Keep the model server private.

For a different Ollama port, set `AG_OLLAMA_URL` to an HTTP origin on loopback or `host.docker.internal`. Do not add `/api`, credentials or query parameters.

**Cloud models.** Obtain your own [OpenAI key](https://platform.openai.com/api-keys) or follow [Anthropic's API key instructions](https://platform.claude.com/docs/en/get-api-key). Set only the chosen provider’s `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` in the server environment. A connection test sends a generic prompt. Cloud tests and generation can incur charges.

Alternatively, copy [the example](../.env.example) to a private `.env` next to `server.mjs`. Set the relevant values there. Restart Node with `node --env-file=.env server.mjs`, or recreate the Compose service with `docker compose up --build`. The plain Node command reads process variables only. Shell variables can take precedence over `.env`. Keep keys out of browser inputs, screenshots, shell history, source files and shared Compose output. Use `docker compose config --quiet` to validate configuration without printing it.

## Automatic analysis

With **Local model**, automatic analysis starts enabled by default. Open **Settings**, then **Model settings** to disable it. OpenAI and Anthropic require a separate opt-in to recurring calls. Model use can incur charges across the watchlist. A product edit can update every brief. Selecting a different hosted model requires a fresh opt-in in the form.

Enable **Update briefs and suggest competitors automatically** to generate a brief and competitor suggestions. The website check under **Product** verifies existing suggestions separately.

### Competitor suggestions

**Read site** checks your product homepage when you request it. Empty fields can receive the site name, description and explicit comparison labels. Check this editable text before saving.

Under **Product**, the server shortlists up to three candidates using your product name, website, description, market, roles and known alternatives. It can rank a built-in list for enterprise search, proposal automation, social media management, email marketing, search visibility, product analytics, sales CRM and meeting scheduling. A matching vendor name and official domain can supply the category when the description is vague. These entries are labeled. If you already listed every other product in a category, the app explains why the shortlist is empty. The **Read site** preview links to comparisons on your own homepage without making a request to another vendor. These links must be checked separately. The list order is used when ranking fails.

For other workflows the selected model suggests names and domains. Provide a description, product domain, known alternative or both market and roles. Names and domains may be wrong or stale.

Enable **Check suggested competitors automatically** per product to visit its public homepage and up to three suggested domains. Only domain names are needed for these website checks. They use the site reader and do not send your description or other candidate names to the sites. The app requires both product identities and a direct comparison linked from at least one of their sites for confirmation. A shared use case, name match or inaccessible page is inconclusive. The app caches the check with the suggestion list. **Check again** uses those same suggestions without a new model call. Unavailable websites are retried after 24 hours while checks are enabled. Rerunning the check does not guarantee a direct comparison exists. Turning off checks cancels future requests. A previously completed check stays with the list.

### Leadership briefs

- Analysis needs one excerpt of at least 60 characters or two distinct shorter excerpts from company updates or supported job boards. A homepage or outside listings alone cannot trigger a brief. The active offer and monitored company determine the brief. The server prioritizes recent, relevant announcements and appointments, then passes up to eight titles, categories, dates and short excerpts to the selected model. Up to two places can go to older material about a tool or workflow the company may already use. The brief links those sources separately. They do not establish current demand. The prompt includes the target name, domain and market, plus the product name, website, description, market and target roles. Automatic analysis skips Brave Search results, direct social page previews, dismissed items, restricted or excluded sources, and updates saved for other offers. Personal profiles, saved passages, exclusions, event notes and plans stay out of automatic prompts.
- Highlights appear while the server queues model jobs one at a time. Results are cached in SQLite separately from manual edits. The server reuses matching inputs and cancels superseded work. If the model fails, check model settings. A later monitoring pass can retry a failed brief.
- References point to the original updates. Briefs label model interpretations, rule-based hypotheses and questions for further research. The app checks source references and may replace unsupported model text with a related hypothesis or a question. Any of these can be wrong. Editorial topics, undated material and older updates provide context. A vacancy cannot establish a hire. A working plan can begin with a single eligible signal. An outside headline can suggest a question, but cannot supply an approved excerpt. An outside listing, financial result, old source or vacancy alone leads to a research note. A reviewed plan needs three distinct, recent, linked excerpts covering a priority, need and role, followed by user confirmation. Automated matches use shared subject terms as a preliminary check. Verify that the passages concern the same project. Active restrictions block drafting. A person reviews the final plan. The app sends no messages.

## Domain monitoring

Saving a domain starts discovery. Existing companies enter the queue on upgrade. Checks run inside the server without an open browser or signed-in user. Start the server again after a reboot. Times use the browser’s local time zone.

- Select **Signals** to see last and next check, source coverage, article dates and filters. **Pause** cancels a running check. **Resume checks** resumes the schedule. **Check now** queues another check once a minute has passed since the previous result.
- Every 30 seconds the scheduler looks for due checks. It handles up to two companies at once. It waits 24 hours after success and retries in six hours if every source fails. Overdue checks resume on startup.
- Each scan samples up to 16 page or feed attempts, at most 20 requests including redirects, plus robots checks. It looks for linked newsrooms, blogs, careers pages, RSS, Atom, JSON feeds, sitemaps and LinkedIn links. If a readable homepage and sitemap yield no leads, the reader can check the news subdomain within the same request limit. HTTPS redirects within the saved domain are allowed. JavaScript, authentication, PDFs and access controls can limit coverage.
- Website results include up to eight links of each type and 24 in total. For two supported job boards linked by the site, a scan can also return up to ten listed openings per board. These are sample sizes. They cannot establish headcount, hires or a complete list of vacancies.
- The database keeps up to 80 results per company, separate from saved sources. **Dismiss** hides an item. Use **Dismissed** to restore it. A changed title, excerpt or publication date can reopen it. Removing or changing the company domain clears its monitoring history.
- Filter **Signals** by **Job posting** for listings on readable careers pages and linked Ashby, Greenhouse or Lever boards. **Not seen at last check** means the newest scan missed that listing. It stays visible for reference and drops out of automatic briefs. A partial scan can miss a role that is still open. **Appointment** shows announcements that name a staffing change. Check the original article to confirm the role and start date.
- **Pin source** opens an optional editable copy. Inspect the excerpt, date and source type before saving. An appointment announcement may describe a future start date or an internal promotion. An opening is a separate signal. A website link to a LinkedIn post is a pointer only. Use a permitted manual excerpt from the original.

The site reader checks leadership and team pages for up to 12 named leaders, job titles, short biographies and links to professional profiles and public CVs. When a site only links to its company LinkedIn page, only that link appears. No LinkedIn login, social profile requests or CV downloads are involved.

### Removing a company

Open **Edit company**, choose **Remove company** and type the domain to confirm. Removal stops monitoring and removes the company, signals, research and saved plans across offers from the workspace. Previously exported copies and backups remain separate. Use **Pause** to keep the history.

### Free outside coverage

Open a company, choose **Set up free search** under **Leadership brief** or **Signals**, then **Enable free search**. No search key is required. The server sends the public brand and fixed search terms to [Apple Podcasts](https://itunes.apple.com/) and [Hacker News search](https://hn.algolia.com/). It sends the public LinkedIn organization slug or a name inferred from the domain to [Exa](https://exa.ai/). These providers can see the queries and server IP. Names from the leadership page help match podcast guests locally. Product descriptions, private notes and login details are never search terms.

A separate daily check returns episode listings, selected news links shared on Hacker News and indexed company posts. It does not listen to recordings or sign in to LinkedIn. Listing dates may differ from publication dates. The app omits the article date when it only knows the submission date. Name collisions, missing coverage and rate limits are possible. Check the original before relying on any result. An unavailable provider does not block the rest of the scan.

Hacker News searches titles for recent articles and URLs for links to company editorial pages shared over the last two years. Submitted titles remain unverified, even for company URLs. Submission dates never substitute for publication dates. The search does not fetch or reproduce article bodies.

Up to 32 outside matches per company are stored locally. Titles, dates and publishers may be included in automatic analysis by the selected model. Pause monitoring to pause searches. **Turn off and remove matches** stops checks and clears this company's outside feed. Separately saved notes and plans stay intact. Re-enabling waits for the next daily check if one already ran.

### Optional paid search with Brave

For additional public LinkedIn posts and press coverage, obtain a [Brave Search API key](https://api-dashboard.search.brave.com/). Configure `BRAVE_SEARCH_API_KEY` in the same private server environment as model keys, restart, then open a company and choose **Signals**, **Additional paid search**, **Configure Brave Search**. Confirm that company individually. Each enabled check may use two billable queries. Disable search in the same panel.

Search covers indexed matches in the past year. It may miss posts or misidentify an organization. Results are temporary links and snippets. They expire after an hour or an earlier restart, pause or opt-out. Search previews cannot prefill sources. Check the original before independently adding permitted material. Review [Brave’s terms](https://api-dashboard.search.brave.com/terms-of-service) before connecting.

## What leaves the workspace

- **Company logos** use the saved domain. When a company appears, the server looks for a PNG or ICO on its HTTPS website or subdomains. No third-party logo directory receives the watchlist. The browser only requests the result from this installation. The server caches successful images in memory for up to 24 hours and misses for an hour. Paused companies use the cache or a neutral icon. Unsupported or restricted sites also get the neutral icon.

- **Monitoring** contacts DNS, company websites and supported job boards. These services can see the server IP and public domains, URLs or board names requested. No workspace name, login, offers, model keys, notes or watchlist file are sent. The site reader obeys robots policy and skips unsupported pages.
- **Free outside coverage** contacts Apple, Algolia and Exa for the companies you enable. Competitor verification contacts product websites separately when enabled.
- **Optional Brave Search** sends public company domain, brand stem or LinkedIn organization slug and search terms to Brave. Search runs only for opted-in companies with a configured key.
- **Read page** contacts the named public HTTPS site for its robots policy and the article. The site sees the request. The importer accepts direct UTF-8 HTML and text pages up to 2 MiB. It does not follow redirects, sign in, run page scripts or send browser cookies. Use the final URL, or paste a permitted excerpt for restricted or unsupported pages, including LinkedIn. Review the preview before saving an excerpt.
- **Summarize saved sources** separately asks for permission, then sends company name, domain, region, offer name, market, target roles and relevant sources to the selected model. The selection includes up to 12 sources, restrictions first and newest first within each group. Each excerpt is limited to the first 1,000 characters for generation. Event notes, exclusion rules, source links, saved plans, excluded sources and unrelated sources stay out of the request. Review citations and conclusions before using the draft.
- Check provider policies before sending sensitive information. Keep exported notes and backups private.

## Backups and updates

1. Stop the app before copying data. With Node, copy the complete private data directory to a new protected location. With Docker, keep the stopped container and run `docker compose cp app:/state/private ../account-brief-backup` using a fresh, private destination. The database includes your email, password hash and company records. The app does not encrypt the workspace.
2. Verify the backup contains `accountgraph.sqlite`. Keep server secrets separate. To rehearse recovery, point a stopped native installation at a private copy using `AG_DATA_DIR`, start it on a free port, sign in and check a known company. Never run two instances against one database.
3. Upgrade the application files while preserving the original data directory or Compose project and volume. Restart Node or rebuild with `docker compose up --build`. Sign in and verify the same watchlist before retiring any backup.

## Limits and troubleshooting

- **Company import.** Use one company per line. Each file can contain up to 100 KB and 50,000 characters. Download the CSV template from **Add companies**.
- **Workspace size.** Keep up to 30 offers and 500 companies, with up to 100 sources and 100 plans per company. Each saved excerpt can contain up to 4,000 characters. The entire workspace must fit within 8 MiB. Long excerpts can reach that limit earlier.
- **Conflicting edits.** If a second tab saved changes, copy unsaved text privately before reloading.
- **Failed generation.** Check the model ID, structured output support, access and source length. Manual review remains available.

Run `node --test` from the project directory for automated checks. The tests use isolated inputs and do not confirm your provider account or Docker installation.
