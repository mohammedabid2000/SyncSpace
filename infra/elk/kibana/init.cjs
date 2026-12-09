const { ELASTICSEARCH_URL, ELASTIC_PASSWORD, KIBANA_PASSWORD } = process.env;

// Elasticsearch can be slow right after it turns healthy, when every service
// starts at once: a timeout, a network error or a temporary status (408, 429,
// 5xx) is tried again. Any other answer, such as 401, is returned as is.
const ATTEMPTS = 12;
const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(url, init = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30000) });
      if (!RETRY_STATUS.has(response.status) || attempt >= ATTEMPTS) return response;
      console.log(`${url.pathname}: HTTP ${response.status}, retry ${attempt}/${ATTEMPTS}`);
    } catch (error) {
      if (attempt >= ATTEMPTS) throw new Error(`${url.pathname}: ${error.message}`);
      console.log(`${url.pathname}: ${error.message}, retry ${attempt}/${ATTEMPTS}`);
    }
    await sleep(5000);
  }
}

function authorization(username, password) {
  return `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
}

async function setupKibana() {
  if (!ELASTICSEARCH_URL || !ELASTIC_PASSWORD || !KIBANA_PASSWORD || KIBANA_PASSWORD.length < 6) {
    throw new Error("Set ELASTIC_PASSWORD and a KIBANA_PASSWORD of at least six characters.");
  }

  const kibanaAuth = authorization("kibana_system", KIBANA_PASSWORD);
  const authenticate = () =>
    request(new URL("/_security/_authenticate", ELASTICSEARCH_URL), {
      headers: { authorization: kibanaAuth },
    });

  const current = await authenticate();
  if (current.ok) {
    console.log("Elasticsearch already accepts the configured kibana_system password.");
    return;
  }
  if (current.status !== 401) {
    throw new Error(`Kibana authentication check returned HTTP ${current.status}.`);
  }

  const update = await request(
    new URL("/_security/user/kibana_system/_password", ELASTICSEARCH_URL),
    {
      method: "POST",
      headers: {
        authorization: authorization("elastic", ELASTIC_PASSWORD),
        "content-type": "application/json",
      },
      body: JSON.stringify({ password: KIBANA_PASSWORD }),
    },
  );
  if (!update.ok) {
    throw new Error(`Could not set the kibana_system password (HTTP ${update.status}). Check ELASTIC_PASSWORD.`);
  }

  const verified = await authenticate();
  if (!verified.ok) {
    throw new Error(`Elasticsearch still rejects kibana_system (HTTP ${verified.status}).`);
  }
  console.log("Set and verified the kibana_system password in Elasticsearch.");
}

setupKibana().catch((error) => {
  console.error(`Kibana setup failed: ${error.message}`);
  process.exitCode = 1;
});
