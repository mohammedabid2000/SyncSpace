# Kibana and the SyncSpace log pipeline

`make up` sets up everything below: the indices, the retention and archive policies, the data views and three dashboards. Open [Kibana](https://localhost:5601) and sign in as `elastic` with the `ELASTIC_PASSWORD` from `.env`.

## What is collected

| Index | What | How it gets there |
| --- | --- | --- |
| `syncspace-nginx-access-YYYY.MM.dd` | One line per HTTPS request: time, request ID, client address, method, path (no query string), status, bytes sent, response time, user agent. | Nginx writes `access.json` → Filebeat → Logstash (`gateway` pipeline). |
| `syncspace-waf-audit-YYYY.MM.dd` | One record per request that ModSecurity blocked or that failed (any 4xx except 404, any 5xx): client, request line, status, matched CRS rules. No headers, no bodies. | ModSecurity writes `modsec_audit.json` → Filebeat → Logstash (`gateway` pipeline). |
| `syncspace-app-YYYY.MM.dd` | What the services write to stdout/stderr: auth, backend, backend-migrate, orchestrator, frontend, postgres, vault, vault-init, vault-unseal. | Docker's `gelf` logging driver → Logstash on UDP 12201 (`app` pipeline). |

```text
nginx ── access.json, modsec_audit.json ──► filebeat ──:5044──► logstash [gateway] ──┐
                                                                                     ├──:9200──► elasticsearch ◄── kibana :5601
services ── stdout/stderr ──► Docker gelf driver ──udp 127.0.0.1:12201──► logstash [app] ──┘
```

The two Logstash pipelines are independent (`infra/elk/logstash/pipelines.yml`): a parsing problem in one never holds up the other.

The `app` pipeline (`infra/elk/logstash/pipeline/app.conf`) takes the service name from its compose label, removes the NestJS colour codes, and parses each format into one `log.level` (`debug`, `info`, `warn`, `error`, `fatal`):

| Service | Format | Example |
| --- | --- | --- |
| backend, orchestrator | NestJS logger | `[Nest] 41 - … LOG [NestApplication] Nest application successfully started` |
| auth | pino JSON (Fastify) | `{"level":30,"msg":"request completed","res":{"statusCode":200}}` |
| postgres | Postgres log | `2026-12-07 16:40:40.415 UTC [404] ERROR: relation "x" does not exist` |
| vault | Vault log | `2026-12-07T16:02:50.437Z [INFO] core: vault is unsealed` |
| frontend | Nginx access and error log | Docker's own health checks are dropped. |

A line in none of these formats gets `error` if the service wrote it to stderr (a stack trace, a crash) and `info` otherwise.

## Dashboards

`kibana-dashboards` imports `infra/elk/kibana/dashboards.ndjson` on every `make up`. Open them from **Dashboards**. Each one shows the last 24 hours and refreshes every 30 s.

| Dashboard | Shows |
| --- | --- |
| **SyncSpace · Gateway traffic** | Requests, 4xx and 5xx counts, 95th-percentile response time; requests over time by status class; status codes; response time (median and p95); busiest paths; methods; user agents; client addresses; every response of 400 and above. |
| **SyncSpace · Security (WAF and rate limiting)** | Requests blocked by the WAF, clients blocked, logins rate limited (429), CRS rules matched; blocks over time by attack type (the CRS `attack-*` tags); what the WAF detected; top rule IDs; most targeted URIs; 403 and 429 over time; the blocked requests themselves. |
| **SyncSpace · Application logs** | Log lines, errors, warnings, services logging; lines over time by service; lines by level; warnings and errors over time; the most frequent ones; the latest warnings and errors. |

A WAF block is an audit record that contains CRS rule **949110** (*Inbound Anomaly Score Exceeded*). The audit log also keeps failed requests, such as a 401 for a wrong password or a 429, and those are not blocks.

To change a dashboard, edit it in Kibana, then go to **Stack Management → Saved objects**, select the SyncSpace objects, choose **Export**, and replace `infra/elk/kibana/dashboards.ndjson` with the exported file. The objects have fixed IDs, so the next `make up` overwrites them instead of making copies.

## Try it

1. Make some traffic, an attack the WAF must block, and enough failed logins to hit the rate limit:

   ```bash
   curl -kfsS https://localhost:8443/api/test
   curl -ks -o /dev/null -w '%{http_code}\n' "https://localhost:8443/?q=<script>alert(1)</script>"   # 403
   for i in $(seq 1 30); do curl -ks -o /dev/null -w '%{http_code} ' -X POST -H 'Content-Type: application/json' \
     -d '{"identifier":"x","password":"y"}' https://localhost:8443/api/auth/login; done; echo        # 401 ... then 429
   ```

2. Open the dashboards. The request, the block and the 429s appear within a few seconds.
3. In **Discover**, pick a data view and try these searches:

   ```text
   nginx.path : "/api/test" and nginx.status : 200
   waf.transaction.messages.details.ruleId : 941100
   service.name : "postgres" and log.level : "error"
   log.level : (warn or error or fatal)
   ```

## Retention and archiving

- **Retention:** the `syncspace-logs` lifecycle policy (`infra/elk/elasticsearch/ilm-policy.json`) deletes each daily index 30 days after it is created. To check it, run `GET syncspace-*/_ilm/explain` in Dev Tools.
- **Archiving:** every night at 01:30 UTC the `syncspace-daily-snapshots` policy takes a snapshot of all `syncspace-*` indices into the `syncspace-snapshots` repository, on the `elasticsearch_snapshots` volume. Snapshots are kept 90 days (at least 3, at most 100), so a log index deleted after 30 days can still be restored. You can see them in **Stack Management → Snapshot and Restore**.

In Dev Tools:

```text
POST _slm/policy/syncspace-daily-snapshots/_execute      # take one now
GET _cat/snapshots/syncspace-snapshots?v                  # list them
POST _snapshot/syncspace-snapshots/<snapshot>/_restore    # bring one index back under a new name
{
  "indices": "syncspace-waf-audit-2026.12.02",
  "rename_pattern": "(.+)",
  "rename_replacement": "restored-$1",
  "ignore_index_settings": ["index.lifecycle.name"]
}
```

`ignore_index_settings` keeps the 30-day policy off the restored copy. Without it, ILM would delete an old index again right away. When you are done, delete the copy with `DELETE restored-syncspace-waf-audit-2026.12.02`.

`make down` keeps the volumes. `make re` or `docker compose down -v` deletes them, logs and snapshots included.

## Accounts

| Account | Used by | Can do |
| --- | --- | --- |
| `elastic` | You in the browser; the one-off jobs `logstash-init`, `kibana-init` and `kibana-dashboards` | Everything |
| `kibana_system` | Kibana itself | Only what Kibana needs |
| `syncspace_log_writer` | Logstash | Create documents in `syncspace-nginx-access-*`, `syncspace-waf-audit-*` and `syncspace-app-*`, nothing else |

Kibana sends no usage data to Elastic (`TELEMETRY_OPTIN=false`).

## If something is missing

- **Kibana says it is not ready.** It takes 1–2 minutes to start. Check `make logs SERVICES="kibana-init kibana"`.
- **No SyncSpace dashboards.** Read `docker compose logs kibana-dashboards`, then run `make up` to import them again.
- **Gateway or WAF data missing.** Follow one request: `docker exec syncspace-nginx tail -1 /var/log/syncspace/access.json` → `docker exec syncspace-filebeat-1 filebeat test output` → `make logs SERVICES=logstash`.
- **App logs missing.** `docker inspect -f '{{.HostConfig.LogConfig.Type}}' syncspace-backend` must print `gelf`, and `docker port syncspace-logstash` must show `12201/udp -> 127.0.0.1:12201`. Lines written while Logstash was down are not sent again (UDP), but `docker logs` still has them.

[Kibana Discover](https://www.elastic.co/guide/en/kibana/8.11/discover.html) · [Dashboards](https://www.elastic.co/guide/en/kibana/8.11/dashboard.html) · [Index lifecycle management](https://www.elastic.co/guide/en/elasticsearch/reference/8.11/index-lifecycle-management.html) · [Snapshot lifecycle management](https://www.elastic.co/guide/en/elasticsearch/reference/8.11/snapshots-take-snapshot.html) · [Docker GELF logging driver](https://docs.docker.com/engine/logging/drivers/gelf/)
