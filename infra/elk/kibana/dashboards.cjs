// One-shot job (the kibana-dashboards service), run on every `make up`.
// Waits for Kibana, imports the SyncSpace data views, saved searches and
// dashboards from dashboards.ndjson, then makes the gateway data view the
// default one. Safe to run again: the objects have fixed IDs, and
// overwrite=true replaces them instead of creating duplicates.
const fs = require("node:fs");

const { KIBANA_URL, ELASTIC_PASSWORD } = process.env;
const file = "/usr/local/share/kibana-dashboards.ndjson";
const defaultDataView = "syncspace-nginx-access";
// 120 tries 5 s apart (10 minutes): a first Kibana start on a busy 8 GB
// machine took about 4 minutes, too close to the old 5-minute limit.
const ATTEMPTS = 120;

const headers = {
  authorization: `Basic ${Buffer.from(`elastic:${ELASTIC_PASSWORD}`).toString("base64")}`,
  // Kibana refuses API writes without this header (CSRF protection).
  "kbn-xsrf": "syncspace",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function kibanaLevel() {
  try {
    const response = await fetch(new URL("/api/status", KIBANA_URL), {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401) return "unauthorized";
    // 503 "Kibana server is not ready yet" while it starts.
    if (!response.ok) return `HTTP ${response.status}`;
    return (await response.json()).status?.overall?.level ?? "unknown";
  } catch {
    return "unreachable";
  }
}

async function waitForKibana() {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const level = await kibanaLevel();
    // "degraded" means a plugin has a problem, but the API works.
    if (level === "available" || level === "degraded") return;
    if (level === "unauthorized") throw new Error("Kibana refused the elastic password; check ELASTIC_PASSWORD.");
    console.log(`Kibana is not ready yet (${level}), retry ${attempt}/${ATTEMPTS}`);
    await sleep(5000);
  }
  throw new Error("Kibana did not become available in time.");
}

async function importObjects() {
  const form = new FormData();
  form.append("file", new Blob([fs.readFileSync(file)]), "dashboards.ndjson");
  const response = await fetch(new URL("/api/saved_objects/_import?overwrite=true", KIBANA_URL), {
    method: "POST",
    headers,
    body: form,
    signal: AbortSignal.timeout(60000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) {
    const errors = (result.errors ?? []).map((e) => `${e.type}/${e.id}: ${e.error?.type ?? "error"}`);
    throw new Error(`import failed (HTTP ${response.status}) ${errors.join(", ") || result.message || ""}`);
  }
  return result.successCount;
}

async function setDefaultDataView() {
  const response = await fetch(new URL("/api/data_views/default", KIBANA_URL), {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ data_view_id: defaultDataView, force: true }),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error(`setting the default data view returned HTTP ${response.status}`);
}

async function main() {
  if (!KIBANA_URL || !ELASTIC_PASSWORD) throw new Error("Set KIBANA_URL and ELASTIC_PASSWORD.");
  await waitForKibana();
  const count = await importObjects();
  await setDefaultDataView();
  console.log(`Imported ${count} Kibana objects (data views, saved searches, dashboards).`);
}

main().catch((error) => {
  console.error(`Kibana dashboards setup failed: ${error.message}`);
  process.exitCode = 1;
});
