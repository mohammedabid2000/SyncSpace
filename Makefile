# Prefer local configuration; fall back to the local development example.
# Checked with the shell each time, because "make up" may create .env.
ENV_FILE ?= $(shell test -e .env && echo .env || echo .env.example)
COMPOSE = docker compose --env-file $(ENV_FILE)
SERVICES ?= vault vault-init frontend nginx postgres postgres-monitor-init redis auth backend elasticsearch logstash kibana kibana-dashboards filebeat prometheus grafana node-exporter cadvisor postgres-exporter docker-socket-proxy orchestrator
# Must match the image in services/orchestrator/src/neko/neko.service.ts.
NEKO_IMAGE ?= ghcr.io/m1k1o/neko/firefox:latest
# Socket of the active Docker context (rootless Docker uses /run/user/<uid>/docker.sock).
DOCKER_SOCKET ?= $(patsubst unix://%,%,$(shell docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null))
export DOCKER_SOCKET
# Address browsers use for Neko WebRTC media: the value in the env file, or
# this machine's LAN address when that value is empty.
NEKO_WEBRTC_NAT1TO1 ?= $(shell bash scripts/neko-host-ip.sh $(ENV_FILE))
export NEKO_WEBRTC_NAT1TO1
HTTP_URL ?= http://localhost:8080
HTTPS_URL ?= https://localhost:8443

.DEFAULT_GOAL := up
.PHONY: up down logs re config ps test db-up db-test psql update-db db-backup db-restore-check admin certs env neko-image

# The Neko image comes last, so a failed download never keeps the site down.
PULL_NEKO = $(if $(filter orchestrator,$(SERVICES)),$(MAKE) --no-print-directory neko-image)

up: env certs
	$(COMPOSE) up -d --build $(SERVICES)
	$(PULL_NEKO)

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f $(SERVICES)

re: env certs
	$(COMPOSE) down -v
	$(COMPOSE) up -d --build --force-recreate $(SERVICES)
	$(PULL_NEKO)

config:
	$(COMPOSE) config --quiet

ps:
	$(COMPOSE) ps

test:
	test "$$(curl -kfsS "$(HTTPS_URL)/api/test")" = "The Back end Already healthy"
	$(COMPOSE) exec -T frontend nginx -t
	$(COMPOSE) exec -T nginx nginx -t
	$(COMPOSE) exec -T frontend wget -q -O /dev/null http://127.0.0.1:3000/
	curl --fail --silent --show-error --insecure --output /dev/null $(HTTPS_URL)/
	curl --fail --silent --show-error --insecure --output /dev/null $(HTTPS_URL)/signin
	curl --fail --silent --show-error --insecure $(HTTPS_URL)/healthz
	curl -kfsS "$(HTTPS_URL)/api/health/db" | grep -q '"database":"connected"'
	curl -ks -o /dev/null -w "%{http_code}" "$(HTTPS_URL)/api/auth/me" | grep -q 401
	curl -ks -o /dev/null -w "%{http_code}" --http1.1 -H "Connection: Upgrade" -H "Upgrade: websocket" -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" --max-time 3 "$(HTTPS_URL)/ws/rooms/make-test" | grep -q 101
	$(COMPOSE) exec -T orchestrator wget -q -O /dev/null http://127.0.0.1:3100/docker/health
	$(COMPOSE) exec -T vault vault status >/dev/null
	$(COMPOSE) exec -T elasticsearch sh -c 'curl -fsS -o /dev/null -u "elastic:$$ELASTIC_PASSWORD" "localhost:9200/_cluster/health?wait_for_status=green&timeout=30s"'
	$(COMPOSE) exec -T elasticsearch sh -c 'curl -fsS -o /dev/null -u "elastic:$$ELASTIC_PASSWORD" localhost:9200/_slm/policy/syncspace-daily-snapshots'
	$(COMPOSE) exec -T elasticsearch sh -c 'curl -fsS -o /dev/null -u "elastic:$$ELASTIC_PASSWORD" http://kibana:5601/api/saved_objects/dashboard/syncspace-gateway'
	$(COMPOSE) exec -T prometheus wget -q -O - http://postgres-exporter:9187/metrics | grep -q '^pg_up 1'
	curl -kfsS -o /dev/null https://localhost:3001/api/health
	$(COMPOSE) exec -T prometheus wget -q -O /dev/null http://localhost:9090/-/ready
	curl -ks -o /dev/null -w "%{http_code}" https://localhost:9090/-/ready | grep -q 401
	$(COMPOSE) exec -T nginx sh -c '[ -z "$$PROMETHEUS_PASSWORD" ] || curl -kfsS -o /dev/null -u "$$PROMETHEUS_USER:$$PROMETHEUS_PASSWORD" https://localhost:9090/-/ready'
	curl -ks -o /dev/null -w "%{http_code}" https://localhost:5601/api/status | grep -qE '^(200|401)$$'
	curl -s -o /dev/null -w "%{http_code}" http://localhost:3001/ | grep -q 301

db-up:
	$(COMPOSE) up -d --wait postgres

db-test:
	$(COMPOSE) exec -T postgres sh -ec 'PGPASSWORD="$$POSTGRES_PASSWORD" psql -h postgres -U "$$POSTGRES_USER" -d "$$POSTGRES_DB" -v ON_ERROR_STOP=1 -c "SELECT current_database(), current_user, 1 AS connection_ok;"'

# Interactive SQL shell; the database network has no host port.
psql:
	$(COMPOSE) exec postgres sh -c 'psql -U "$$POSTGRES_USER" -d "$$POSTGRES_DB"'

# Apply the configured password without deleting PostgreSQL data.
update-db:
	bash scripts/update-db.sh "$(ENV_FILE)"

# Dump the database to backups/ (newest 14 kept), and prove the newest dump
# restores, in a temporary database that is dropped afterwards.
db-backup:
	bash scripts/db-backup.sh "$(ENV_FILE)"

db-restore-check:
	bash scripts/db-restore-check.sh "$(ENV_FILE)"

admin:
	$(COMPOSE) exec -T auth node /vault/load-secrets.mjs node --input-type=module < scripts/create-local-admin.mjs

# Create .env on first use. An ENV_FILE given on the command line is only
# checked, never created. Application secrets live in Vault, not in .env.
env:
	bash scripts/prepare-env.sh $(if $(filter command line environment,$(origin ENV_FILE)),"$(ENV_FILE)",)

# The socket proxy blocks image pulls, so the orchestrator needs this image to
# be on the host already.
neko-image:
	@docker image inspect $(NEKO_IMAGE) >/dev/null 2>&1 && exit 0; \
	for try in 1 2 3; do docker pull $(NEKO_IMAGE) && exit 0; echo "Neko image: attempt $$try of 3 failed."; done; \
	echo "The stack is up, but rooms cannot start a browser. Run 'make neko-image' again." >&2; exit 1

# FORCE=1 rotates the local certificate; recreate nginx after rotation.
certs:
	bash scripts/generate-local-certs.sh $(if $(filter 1,$(FORCE)),--force,)
