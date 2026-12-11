// One-off setup run before Logstash starts (see the logstash-init service).
// Prepares Elasticsearch for the SyncSpace logs: retention (ILM), archiving
// (snapshots), the index templates and the account Logstash writes with.
// Uses the elastic superuser so the long-running services never need it.
const fs = require("node:fs");

const { ELASTIC_PASSWORD, LOGSTASH_ES_PASSWORD } = process.env;
const accessPattern = "syncspace-nginx-access-*";
const wafPattern = "syncspace-waf-audit-*";
const appPattern = "syncspace-app-*";
const policyName = "syncspace-logs";
const policyFile = "/usr/local/share/ilm-policy.json";
const repository = "syncspace-snapshots";
const snapshotPolicy = "syncspace-daily-snapshots";
const writer = "syncspace_log_writer";

const keyword = { type: "keyword" };

// Elasticsearch can take a while to answer right after it turns healthy (it
// is still creating its security index), especially when every service
// starts at once. A slow or temporarily failing request is tried again
// instead of failing the whole start; a refused password still fails at once.
const ATTEMPTS = 12;
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function configureLogstash() {
  if (!ELASTIC_PASSWORD || !LOGSTASH_ES_PASSWORD || LOGSTASH_ES_PASSWORD.length < 6) {
    throw new Error("Set ELASTIC_PASSWORD and a LOGSTASH_ES_PASSWORD of at least six characters.");
  }

  const authorization = `Basic ${Buffer.from(`elastic:${ELASTIC_PASSWORD}`).toString("base64")}`;

  async function put(path, body) {
    for (let attempt = 1; ; attempt++) {
      let response;
      try {
        response = await fetch(`http://elasticsearch:9200${path}`, {
          method: "PUT",
          headers: { authorization, "content-type": "application/json" },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(30000),
        });
      } catch (error) {
        if (attempt >= ATTEMPTS) throw new Error(`${path}: ${error.message}`);
        console.log(`${path}: ${error.message}, retry ${attempt}/${ATTEMPTS}`);
        await sleep(5000);
        continue;
      }
      if (response.ok) return;
      const text = await response.text();
      if (attempt >= ATTEMPTS || !RETRY_STATUS.has(response.status)) {
        throw new Error(`${path} returned HTTP ${response.status}: ${text}`);
      }
      console.log(`${path}: HTTP ${response.status}, retry ${attempt}/${ATTEMPTS}`);
      await sleep(5000);
    }
  }

  // Retention: daily indices are deleted 30 days after they are created.
  await put(`/_ilm/policy/${policyName}`, JSON.parse(fs.readFileSync(policyFile, "utf8")));

  // Archiving: every night a snapshot of all SyncSpace log indices goes to the
  // elasticsearch_snapshots volume (path.repo). Snapshots are kept 90 days, so
  // a log index deleted by the 30-day policy can still be restored from them.
  await put(`/_snapshot/${repository}`, {
    type: "fs",
    settings: { location: "/usr/share/elasticsearch/snapshots", compress: true },
  });
  await put(`/_slm/policy/${snapshotPolicy}`, {
    schedule: "0 30 1 * * ?",
    name: "<syncspace-logs-{now/d}>",
    repository,
    config: {
      indices: ["syncspace-*"],
      ignore_unavailable: true,
      include_global_state: false,
    },
    retention: { expire_after: "90d", min_count: 3, max_count: 100 },
  });

  const settings = {
    number_of_shards: 1,
    number_of_replicas: 0,
    "index.lifecycle.name": policyName,
  };

  await put("/_index_template/syncspace-nginx-access", {
    index_patterns: [accessPattern],
    priority: 200,
    template: {
      settings,
      mappings: {
        properties: {
          "@timestamp": { type: "date" },
          nginx: {
            properties: {
              request_id: keyword,
              client_ip: { type: "ip" },
              method: keyword,
              path: keyword,
              status: { type: "integer" },
              bytes_sent: { type: "long" },
              duration_seconds: { type: "double" },
              user_agent: { type: "keyword", ignore_above: 512 },
            },
          },
        },
      },
    },
  });

  // ModSecurity audit records: map the fields worth searching, keep the rest
  // in _source only (dynamic: false) so odd headers never break indexing.
  await put("/_index_template/syncspace-waf-audit", {
    index_patterns: [wafPattern],
    priority: 200,
    template: {
      settings,
      mappings: {
        properties: {
          "@timestamp": { type: "date" },
          waf: {
            dynamic: false,
            properties: {
              transaction: {
                properties: {
                  client_ip: keyword,
                  unique_id: keyword,
                  request: {
                    properties: {
                      method: keyword,
                      uri: keyword,
                      http_version: keyword,
                    },
                  },
                  response: {
                    properties: { http_code: { type: "integer" } },
                  },
                  messages: {
                    properties: {
                      message: { type: "text", fields: { keyword } },
                      details: {
                        properties: {
                          ruleId: keyword,
                          severity: keyword,
                          data: { type: "text" },
                          match: { type: "text" },
                          tags: keyword,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  // Service logs from the app pipeline. Only these fields are searchable;
  // anything else a service logs (the raw pino object, for example) stays in
  // _source, where Discover still shows it.
  await put("/_index_template/syncspace-app", {
    index_patterns: [appPattern],
    priority: 200,
    template: {
      settings,
      mappings: {
        dynamic: false,
        properties: {
          "@timestamp": { type: "date" },
          message: { type: "text", fields: { keyword: { type: "keyword", ignore_above: 512 } } },
          service: { properties: { name: keyword } },
          log: { properties: { level: keyword, logger: keyword } },
          container: {
            properties: {
              name: keyword,
              id: keyword,
              image: { properties: { name: keyword } },
            },
          },
          host: { properties: { name: keyword } },
          process: { properties: { pid: { type: "long" } } },
          http: {
            properties: {
              request: { properties: { method: keyword } },
              response: { properties: { status_code: { type: "integer" } } },
            },
          },
          url: { properties: { path: keyword } },
          error: {
            properties: {
              type: keyword,
              message: { type: "text" },
              stack_trace: { type: "text", index: false },
            },
          },
        },
      },
    },
  });

  await put(`/_security/role/${writer}`, {
    cluster: ["monitor"],
    indices: [{ names: [accessPattern, wafPattern, appPattern], privileges: ["create_index", "create_doc"] }],
  });
  await put(`/_security/user/${writer}`, {
    password: LOGSTASH_ES_PASSWORD,
    roles: [writer],
  });
  console.log(
    "Configured log retention, nightly snapshots, the Nginx, WAF and app index templates, and the Logstash writer.",
  );
}

configureLogstash().catch((error) => {
  console.error(`Logstash setup failed: ${error.message}`);
  process.exitCode = 1;
});
