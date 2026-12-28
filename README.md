# Account Brief by Scabera

**Which companies are worth researching this week?** I’m [Reda Maouhoub](https://maouhoub.com/), a B2B growth marketer. I built Account Brief to connect public company updates to a specific product and decide what to investigate before reaching out.

This self-hosted B2B account research tool checks company news, blog posts, leadership announcements and job openings. Add a domain to your watchlist, read the brief and follow each claim back to its source.

[Watch the 37-second Microsoft walkthrough](docs/media/tour.mp4) · [See the watchlist](docs/media/watchlist.png) · [Review the draft](docs/media/plan.png) · [Install locally](#start-a-private-workspace)

![Microsoft leadership brief with a question about human review time, linked sources and a Needs research decision](docs/media/brief.png)

## Researching Microsoft

Start with `microsoft.com`. In this example, the product helps support teams check answers against internal documents. Account Brief found Microsoft’s [research on AI at work](https://news.microsoft.com/source/emea/2026/12/the-new-future-of-work/) and [position on AI safety](https://blogs.microsoft.com/blog/2026/12/08/ai-safety-cant-wait/).

The two publications raise a practical question. **Does AI still save time once someone checks the answer?** A support team could compare how long it takes to approve the same answer with and without source citations.

The [source list](docs/media/evidence.png) shows what Microsoft published. The brief labels the interpretation as a hypothesis. Neither article identifies a team looking for a supplier, so the [working plan](docs/media/plan.png) stays in **Needs research**. Saving a plan never sends a message or updates a CRM.

## What hiring signals tell you

Open **Signals** and filter by **Job posting** or **Appointment**.

- A [job posting from Linear](docs/media/job.png) showed a marketing role on its linked Ashby board. Check the original listing before assuming the role is still open.
- A [Vercel appointment](docs/media/hire.png) linked to the company’s [announcement of a country manager for Japan](https://vercel.com/blog/kazunari-hanao-joins-vercel-as-country-manager-japan). The publication date can differ from the start date.

Microsoft Careers restricted automated access during this example. A company can still be hiring when a scan finds no vacancies. The walkthrough uses public sources and a local model. Your workspace starts empty.

## Start a private workspace

Choose one method from the extracted project directory. Public website monitoring and source highlights work without an API key.

| Runtime | Start | Find your first setup code |
| --- | --- | --- |
| Node.js 24.2 or newer in the 24 series | `node server.mjs` | Read `data/setup-code` privately |
| Docker with Linux containers and Compose v2 or newer | `docker compose up --build` | In a second terminal, run `docker compose exec app cat /state/private/setup-code` |

Open [Account Brief](http://127.0.0.1:3483/). Create the owner account using the code, your email and a password of at least 12 characters. Keep the code and password private. Node and Docker use separate data stores.

Forgot your password? [Reset it from the host terminal](docs/SELF_HOST.md#reset-the-owner-password). Your watchlist stays intact.

## Research your first account

1. **Describe your product.** Enter your website and choose **Read site** to fill empty fields from your homepage. Add your market, target roles and the problem you solve.
2. **Add companies.** Paste domains or import a CSV with columns `domain,company,market`. The server checks public sources daily, even when your browser is closed. Pause a company under **Signals**.
3. **Choose a model.** Review source highlights on their own, run Ollama locally or connect your own OpenAI or Anthropic account. For automatic analysis, enable **Update briefs and suggest competitors automatically** in **Model settings**. Hosted model calls can incur charges.
4. **Read the leadership brief.** With automatic analysis enabled, a brief starts with one detailed excerpt or two shorter ones from company updates or job boards. Outside headlines alone stay in source highlights. Review the original sources and check **What may already be covered**. A company may already have a solution.
5. **Decide whether to follow up.** Under **Outreach plan**, a single relevant source can start a research note or exploratory draft. **Ready for review** requires three distinct linked excerpts from the past 180 days that connect a priority, a business need and the role responsible for the same project. Check the original passages before saving a reviewed plan.

![Adding Microsoft, Linear and Vercel by domain](docs/media/onboarding.png)

[Mobile setup](docs/media/mobile-onboarding.png) · [Mobile watchlist](docs/media/mobile-watchlist.png) · [Mobile brief](docs/media/mobile-brief.png)

## Sources and limits

Account Brief checks company sites, linked feeds and supported job boards on Greenhouse, Lever and Ashby. A job listing alone cannot establish that someone was hired. Leadership profiles appear when the company publishes them.

For podcasts, outside news and indexed LinkedIn posts, choose **Set up free search** on a company. Enabling this sends public company identifiers to Apple Podcasts, Hacker News search and Exa. Results can be incomplete or outdated. Check each link before drawing conclusions. Private LinkedIn posts are inaccessible.

Automatic analysis can suggest competitors. Under **Product**, enable **Check suggested competitors automatically** to compare up to three suggested websites with yours. A shared use case is a reason to investigate. The app looks for a direct comparison between both products before confirming a match.

The [self-hosting guide](docs/SELF_HOST.md) covers setup, model keys, [what leaves your workspace](docs/SELF_HOST.md#what-leaves-the-workspace), backups and recovery.

## About the author

I work on product positioning, go-to-market strategy and B2B lead generation. I build marketing tools for prospect research and SEO, and write about [how I prioritise target accounts](https://maouhoub.com/insights/how-to-build-b2b-account-prioritisation/).

[Reda Maouhoub](https://maouhoub.com/) · [LinkedIn](https://www.linkedin.com/in/maouhoubreda/) · [GitHub](https://github.com/KOTF-py)

## Personal beta and business licensing

The [personal use license](LICENSE) covers private, noncommercial use by one individual. Business, client and organizational use, including internal evaluation, requires a separate written license from Scabera. Contact [reda@scabera.com](mailto:reda@scabera.com) for licensing, connector setup or deployment in your environment. Keep passwords, keys and prospect data out of support requests.
