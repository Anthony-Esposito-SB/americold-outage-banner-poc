#!/usr/bin/env node
/**
 * Pulls active outages from ServiceNow's cmdb_ci_outage table and writes a
 * small, sanitized public feed (site/outages.json) for the status page and
 * the Staffbase banner.
 *
 * Credentials come from environment variables (GitHub Actions secrets) and are
 * never written to the output.
 *
 * Env:
 *   SN_INSTANCE        required  e.g. https://americolddev.service-now.com
 *   SN_CLIENT_ID       OAuth client id      } OAuth (preferred). Uses the
 *   SN_CLIENT_SECRET   OAuth client secret  } client_credentials grant, or the
 *   SN_USERNAME        optional             } password grant if username and
 *   SN_PASSWORD        optional             } password are also set.
 *                      (username+password without client id = Basic auth)
 *   SN_QUERY           optional  encoded query (default: open outages tied to a CI and task)
 *   SN_LIMIT           optional  max outages (default 25)
 *   OUT_FILE           optional  default site/outages.json
 *   LIVE_URL           optional  URL of the currently published outages.json; used
 *                                to skip redeploying when nothing changed
 *   HEARTBEAT_MINUTES  optional  redeploy at least this often even if unchanged (default 60)
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { appendFileSync } from 'node:fs';

const env = process.env;

function fail(msg) {
  console.error(`::error::${msg}`);
  process.exit(1);
}

const INSTANCE = (env.SN_INSTANCE || '').replace(/\/+$/, '');
if (!INSTANCE) fail('SN_INSTANCE is not set (e.g. https://americolddev.service-now.com).');

const OUT_FILE = env.OUT_FILE || 'site/outages.json';
const QUERY = env.SN_QUERY || 'end=NULL^cmdb_ci!=NULL^task_number!=NULL';
const LIMIT = String(env.SN_LIMIT || 25);
const HEARTBEAT_MINUTES = Number(env.HEARTBEAT_MINUTES || 60);

async function getAuthHeader() {
  const { SN_CLIENT_ID: id, SN_CLIENT_SECRET: secret, SN_USERNAME: user, SN_PASSWORD: pass } = env;

  if (id && secret) {
    const body = new URLSearchParams({ client_id: id, client_secret: secret });
    if (user && pass) {
      body.set('grant_type', 'password');
      body.set('username', user);
      body.set('password', pass);
    } else {
      body.set('grant_type', 'client_credentials');
    }
    const res = await fetch(`${INSTANCE}/oauth_token.do`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
    });
    const text = await res.text();
    if (!res.ok) {
      fail(
        `OAuth token request failed (HTTP ${res.status}). ` +
          `If this is "access_denied"/"invalid_client", the ServiceNow OAuth app may need the ` +
          `client_credentials grant enabled, or SN_USERNAME/SN_PASSWORD for the password grant. ` +
          `Response: ${text.slice(0, 300)}`
      );
    }
    let token;
    try {
      token = JSON.parse(text).access_token;
    } catch {
      /* handled below */
    }
    if (!token) fail(`OAuth response had no access_token: ${text.slice(0, 300)}`);
    return `Bearer ${token}`;
  }

  if (user && pass) return 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');

  fail('No credentials. Set SN_CLIENT_ID + SN_CLIENT_SECRET (OAuth) or SN_USERNAME + SN_PASSWORD (Basic).');
}

// With sysparm_display_value=all every field is { value, display_value }.
const raw = (rec, key) => {
  const f = rec[key];
  if (f == null) return '';
  return typeof f === 'object' ? String(f.value ?? '') : String(f);
};
const shown = (rec, key) => {
  const f = rec[key];
  if (f == null) return '';
  return typeof f === 'object' ? String(f.display_value ?? f.value ?? '') : String(f);
};
// ServiceNow stores date/times in UTC as "YYYY-MM-DD HH:mm:ss".
const toIso = (s) => (s && /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/.test(s) ? s.replace(' ', 'T') + 'Z' : null);

async function fetchOutages(auth) {
  const params = new URLSearchParams({
    sysparm_query: `${QUERY}^ORDERBYDESCbegin`,
    sysparm_limit: LIMIT,
    sysparm_display_value: 'all',
    sysparm_exclude_reference_link: 'true',
    sysparm_fields: 'number,short_description,details,message,type,begin,end,cmdb_ci,sys_updated_on',
  });
  const url = `${INSTANCE}/api/now/table/cmdb_ci_outage?${params}`;
  const res = await fetch(url, { headers: { Authorization: auth, Accept: 'application/json' } });
  const text = await res.text();
  if (!res.ok) fail(`Outage table request failed (HTTP ${res.status}): ${text.slice(0, 300)}`);

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    fail(`Outage table returned non-JSON: ${text.slice(0, 300)}`);
  }
  const rows = Array.isArray(data.result) ? data.result : [];

  return rows.map((r) => ({
    id: raw(r, 'number'),
    title: shown(r, 'short_description') || 'Service outage',
    service: shown(r, 'cmdb_ci'),
    details: shown(r, 'message') || shown(r, 'details'),
    type: raw(r, 'type'),
    begin: toIso(raw(r, 'begin')),
    end: toIso(raw(r, 'end')),
    updated: toIso(raw(r, 'sys_updated_on')),
  }));
}

async function shouldDeploy(outages) {
  if (!env.LIVE_URL) return true;
  try {
    const res = await fetch(`${env.LIVE_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return true;
    const live = await res.json();
    const same = JSON.stringify(live.outages) === JSON.stringify(outages);
    const ageMin = (Date.now() - Date.parse(live.generatedAt)) / 60000;
    if (!same) console.log('Outages changed since last publish.');
    else if (!(ageMin < HEARTBEAT_MINUTES)) console.log(`No change, but live feed is ${Math.round(ageMin)} min old (heartbeat).`);
    return !same || !(ageMin < HEARTBEAT_MINUTES);
  } catch {
    return true; // first run, or Pages not up yet
  }
}

const auth = await getAuthHeader();
const outages = await fetchOutages(auth);
const feed = { generatedAt: new Date().toISOString(), outages };

await mkdir(dirname(OUT_FILE), { recursive: true });
await writeFile(OUT_FILE, JSON.stringify(feed, null, 2) + '\n');
console.log(`Wrote ${outages.length} active outage(s) to ${OUT_FILE}`);
for (const o of outages) console.log(`  ${o.id}  ${o.title}${o.service ? ` [${o.service}]` : ''}`);

const deploy = await shouldDeploy(outages);
console.log(deploy ? 'Will publish.' : 'Unchanged; skipping publish.');
if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `changed=${deploy}\n`);
