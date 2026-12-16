# ServiceNow outage banner for Staffbase

Shows active ServiceNow outages (`cmdb_ci_outage`) on a public status page and as a
banner on the Staffbase homepage. Everything is hosted on GitHub Pages.

```
ServiceNow  --(GitHub Action, every ~5 min, creds in repo secrets)-->  outages.json
                                                                          |
                         GitHub Pages:  index.html (status page)  <-------+
                                        banner.js  (Staffbase)    <-------+
```

The browser never calls ServiceNow. Only the Action does, using credentials stored as
GitHub secrets. What gets published is a cleaned-up feed: outage number, title,
affected service, message, and start time. It contains no sys_ids, user names, or
credentials.

## Files

| Path | What it does |
|---|---|
| `scripts/fetch-outages.mjs` | Gets an OAuth token, queries the outage table, writes `site/outages.json`. No dependencies (Node 20+). |
| `.github/workflows/outages.yml` | Runs the script every 5 min and publishes `site/` to Pages. On scheduled runs it only redeploys when the outages change, or once an hour as a heartbeat. |
| `site/index.html` | Public status page. |
| `site/banner.js` | Embeddable banner. It uses shadow DOM, so Staffbase CSS can't break it and it can't break Staffbase. |

## Setup

1. **Create the repo** (public, or private on a plan that allows Pages from private repos) and push these files to `main`.
2. **Settings > Pages > Build and deployment > Source: GitHub Actions.**
3. **Settings > Secrets and variables > Actions**
   - Variables: `SN_INSTANCE` = `https://americolddev.service-now.com`
   - Secrets: `SN_CLIENT_ID`, `SN_CLIENT_SECRET`
   - Optional secrets: `SN_USERNAME`, `SN_PASSWORD`. Set these only if their OAuth app uses the password grant instead of client credentials.
   - Optional variables: `SN_QUERY` to override the filter (default `end=NULL^cmdb_ci!=NULL^task_number!=NULL`); `FEED_URL` if Pages uses a custom domain.
4. **Actions > Refresh outage feed > Run workflow.** Check the log. It prints each outage it found, or a clear error if ServiceNow rejects the token or the query.
5. Visit `https://<owner>.github.io/<repo>/` to see the status page.

## Add the banner to Staffbase

Load the script in the customer's Staffbase custom JavaScript:

```html
<script src="https://<owner>.github.io/<repo>/banner.js" async></script>
```

If the custom JS field takes plain JavaScript rather than HTML, use this instead:

```js
window.OutageBannerConfig = {
  feedUrl: 'https://<owner>.github.io/<repo>/outages.json',
  statusUrl: 'https://<owner>.github.io/<repo>/',
  paths: '^/?$'          // homepage only; remove to show on every page
};
var s = document.createElement('script');
s.src = 'https://<owner>.github.io/<repo>/banner.js';
s.async = true;
document.head.appendChild(s);
```

Options (`data-*` attribute on the script tag, or key in `OutageBannerConfig`):

| Attribute / key | Default | Purpose |
|---|---|---|
| `data-feed` / `feedUrl` | `outages.json` next to banner.js | Feed location |
| `data-status-url` / `statusUrl` | status page next to banner.js | "View service status" link |
| `data-mount` / `mount` | top of `<body>` | CSS selector to render inside, e.g. a homepage widget container |
| `data-paths` / `paths` | all pages | Regex on `location.pathname` |
| `data-poll` / `poll` | `120` | Seconds between feed checks (min 30) |
| `data-dismissible` / `dismissible` | `true` | Shows a close button. A dismissal lasts for the browser session and resets when the outages change. |
| `data-sticky` / `sticky` | `false` | Pin banner to the top of the viewport |

The banner handles single-page navigation. It re-checks the route and re-attaches if
the mount point is re-rendered.

## Things to know

- **Latency.** GitHub's 5-minute cron often starts late under load, and Pages caches files for up to about 10 minutes. Expect a new outage to show up 5–20 minutes after it's created in ServiceNow. If they need it within seconds, a ServiceNow Business Rule could push to a small serverless endpoint instead. That's the next step if this is too slow.
- **GitHub turns off scheduled workflows after 60 days with no repo activity.** Any commit, or re-enabling the workflow, restarts it.
- **The feed is public.** Anyone with the URL can see active outage titles and affected systems. Confirm that's acceptable to the customer. If it isn't, host the feed somewhere access-controlled.
- **Network access.** If their ServiceNow instance restricts inbound IPs, GitHub-hosted runners won't get through. They'll need to allow GitHub's runner ranges or you'll need a self-hosted runner.
- **CSP.** If Staffbase's Content-Security-Policy blocks `*.github.io` scripts or fetches, that domain has to be allowed.
- The credentials provided are for the **dev** instance (`americolddev`). Swap `SN_INSTANCE` and the secrets for production.

## Local test

```bash
SN_INSTANCE=https://americolddev.service-now.com SN_CLIENT_ID=... SN_CLIENT_SECRET=... \
  node scripts/fetch-outages.mjs
npx serve site   # then open http://localhost:3000
```
