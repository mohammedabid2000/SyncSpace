# Security

What protects SyncSpace at the infrastructure level, what each measure stops, and what is still open. See [networking.md](networking.md) for the network layout.

## 1. HTTPS everywhere a browser connects

- Nginx terminates TLS on port 8443 with the certificate from `scripts/generate-local-certs.sh` (`make certs`). Port 8080 only redirects to HTTPS (`NGINX_ALWAYS_TLS_REDIRECT=on`).
- Behind Nginx, containers talk plain HTTP on private Docker networks. The subject allows this for traffic inside the backend.
- The private key is generated locally and ignored by Git (`.gitignore`), never committed.
- Locally the certificate is self-signed, so browsers warn and `curl` needs `-k`. On a server, replace it with a Let's Encrypt certificate.

Check: `openssl s_client -connect localhost:8443 </dev/null | grep -E "subject|Protocol"`.

## 2. Web Application Firewall (ModSecurity + OWASP CRS)

- The Nginx image is `owasp/modsecurity-crs`, with `MODSEC_RULE_ENGINE=On`: matching requests are **blocked** with 403, not just logged.
- It inspects every request, including `/api/` JSON bodies and the WebSocket upgrade on `/ws/`, before anything reaches the backend.
- Covered attack classes include SQL injection, XSS, path traversal, remote file inclusion, scanner signatures and protocol abuse.
- Allowed methods are GET, HEAD, POST, OPTIONS, PATCH and DELETE (`ALLOWED_METHODS`). The CRS default has no PATCH or DELETE, which the REST API needs.
- **Temporary:** nginx answers 403 to every write on `/api/users`, because those backend routes have no auth guard yet. Remove the rule when they do.
- Login and register are rate-limited in nginx to slow down password guessing.

Check:

```bash
curl -ks -o /dev/null -w "%{http_code}\n" "https://localhost:8443/?q=<script>alert(1)</script>"   # 403
curl -ks -o /dev/null -w "%{http_code}\n" "https://localhost:8443/api/rooms?id=1'%20OR%20'1'='1"  # 403
```

### Audit log

Every blocked or failed request is written as one JSON line to `/var/log/syncspace/modsec_audit.json`, shipped by Filebeat, and indexed as `syncspace-waf-audit-*`. In Kibana, search for example `waf.transaction.messages.details.ruleId : 941100`.

Only audit parts **A, H and Z** are kept: client, request line, status and matched rules. Request headers (B) and bodies (I, J, E) are left out, so tokens, cookies and passwords never reach the disk or Elasticsearch. Logstash also removes `Authorization` and `Cookie` headers, in case the parts are ever widened.

## 3. Network isolation

- **Postgres** is only on the `database` network, which is `internal`. Nginx and the internet cannot reach it, and it cannot reach the internet.
- **Host ports** are all bound to `127.0.0.1`, so other machines on the same network cannot reach Kibana, Vault, Prometheus or the debug ports.
- **The backend** is only reachable from outside through Nginx, so every request passes the WAF. Port 3002 is for local debugging.

## 4. Docker socket hardening

The orchestrator has to create Neko containers, which needs the Docker API. Mounting `/var/run/docker.sock` directly would give it full control of the host.

Instead:

- only `docker-socket-proxy` (`tecnativa/docker-socket-proxy`) mounts the socket, read-only, on the internal `docker-api` network;
- the orchestrator reaches it with `DOCKER_HOST=tcp://docker-socket-proxy:2375`;
- the proxy allows `_ping` and the container endpoints (list, create, start, stop, remove) and answers **403** for images, volumes, networks, exec, swarm and system information.

Check from inside the orchestrator:

```bash
docker exec syncspace-orchestrator wget -qS -O /dev/null http://docker-socket-proxy:2375/containers/json   # 200
docker exec syncspace-orchestrator wget -qS -O /dev/null http://docker-socket-proxy:2375/images/json       # 403
```

**Limit:** the proxy filters which endpoints are called, not what a create request contains. A compromised orchestrator could still ask for a privileged container. The orchestrator code therefore hard-codes the Neko image and container settings (`services/orchestrator/src/neko/neko.service.ts`), and its session API requires the `x-orchestrator-token` header (401 otherwise).

## 5. Secrets

- Credentials live in `.env`, which Git ignores. `.env.example` holds placeholders only, and `make up` refuses the example `JWT_SECRET`.
- Each ELK component has its own least-privilege account:
  - Logstash writes as `syncspace_log_writer`, which can only create documents in `syncspace-nginx-access-*` and `syncspace-waf-audit-*`;
  - Kibana connects as `kibana_system`;
  - only the one-off init jobs use the `elastic` superuser.
- Trivy scans the repository for leaked secrets and HIGH/CRITICAL vulnerabilities in CI.

## 6. Log retention

The `syncspace-logs` lifecycle policy deletes daily log indices 30 days after creation, so logs (which contain client IPs) are not kept forever. `logstash-init` loads it from `infra/elk/elasticsearch/ilm-policy.json`.

## Still open

| Item | Owner |
|---|---|
| Vault runs in **dev mode**: in-memory, root token from `.env`. Move to server mode with file storage, unsealing, and one policy per service, then have the services read their secrets from Vault instead of `.env`. | DevOps + Dev 4 |
| cAdvisor mounts `/var/run` read-only, which includes the Docker socket, so the socket proxy is not the only container that can reach it. | DevOps |
| `postgres-exporter` uses the application's database user. Give it a read-only `pg_monitor` role. | DevOps |
| The backend's `/users` routes and the room WebSocket have no authentication. | Dev 3 |
| Production TLS certificate (Let's Encrypt) and firewall rules for 443 and the Neko UDP range. | DevOps, at deployment |
| TURN server for WebRTC users behind strict NAT. | DevOps + Dev 2 |
| Neko containers publish their ports on the host and have no CPU or memory limits yet. | Dev 2 |
