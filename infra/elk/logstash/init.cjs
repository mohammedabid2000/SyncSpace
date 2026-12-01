// One-off setup run before Logstash starts (see the logstash-init service).
// Uses the elastic superuser so the long-running services never need it.
const fs = require("node:fs");

const { ELASTIC_PASSWORD, LOGSTASH_ES_PASSWORD } = process.env;
const accessPattern = "syncspace-nginx-access-*";
const wafPattern = "syncspace-waf-audit-*";
const policyName = "syncspace-logs";
const policyFile = "/usr/local/share/ilm-policy.json";
const writer = "syncspace_log_writer";

const keyword = { type: "keyword" };

async function configureLogstash() {
  if (!ELASTIC_PASSWORD || !LOGSTASH_ES_PASSWORD || LOGSTASH_ES_PASSWORD.length < 6) {
    throw new Error("Set ELASTIC_PASSWORD and a LOGSTASH_ES_PASSWORD of at least six characters.");
  }

  const authorization = `Basic ${Buffer.from(`elastic:${ELASTIC_PASSWORD}`).toString("base64")}`;

  async function put(path, body) {
    const response = await fetch(`http://elasticsearch:9200${path}`, {
      method: "PUT",
      headers: { authorization, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      throw new Error(`${path} returned HTTP ${response.status}: ${await response.text()}`);
    }
  }

  // Retention: daily indices are deleted 30 days after they are created.
  await put(`/_ilm/policy/${policyName}`, JSON.parse(fs.readFileSync(policyFile, "utf8")));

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
              method: keyword,
              path: keyword,
              status: { type: "integer" },
              duration_seconds: { type: "double" },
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

  await put(`/_security/role/${writer}`, {
    cluster: ["monitor"],
    indices: [{ names: [accessPattern, wafPattern], privileges: ["create_index", "create_doc"] }],
  });
  await put(`/_security/user/${writer}`, {
    password: LOGSTASH_ES_PASSWORD,
    roles: [writer],
  });
  console.log("Configured log retention, the Nginx and WAF index templates, and the Logstash writer.");
}

configureLogstash().catch((error) => {
  console.error(`Logstash setup failed: ${error.message}`);
  process.exitCode = 1;
});
