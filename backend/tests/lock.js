import fetch from "node-fetch";

const URL = "http://localhost:8080/api/subscriptions/create-checkout-session";

if (!process.env.TEST_TOKEN) {
  console.error("Set TEST_TOKEN to a valid access token before running this test.");
  process.exit(1);
}

const HEADERS = {
  "Content-Type": "application/json",
  Authorization: `Bearer ${process.env.TEST_TOKEN}`,
  Accept: "application/json, text/plain, */*",
};

const PAYLOAD = JSON.stringify({ plan: "standard" });
const CONCURRENCY = 50; // number of concurrent requests

let successCount = 0;
let lockedCount = 0;
let otherCount = 0;

async function sendRequest(id) {
  const start = Date.now();
  try {
    const res = await fetch(URL, {
      method: "POST",
      headers: HEADERS,
      body: PAYLOAD,
    });

    const elapsed = Date.now() - start;
    const text = await res.text();

    const timestamp = new Date().toISOString();
    if (res.status === 200 || res.status === 201) {
      successCount++;
      console.log(
        `[${timestamp}] #${id} - SUCCESS (${res.status}) - ${elapsed} ms`,
      );
    } else if (res.status === 403 && text.includes("LOCKED")) {
      lockedCount++;
      console.log(`[${timestamp}] #${id} - LOCKED (${res.status})`);
    } else {
      otherCount++;
      console.log(`[${timestamp}] #${id} - ERROR (${res.status}) - ${text}`);
    }
  } catch (err) {
    otherCount++;
    console.error(`#${id} - ERROR`, err);
  }
}

async function main() {
  const requests = [];
  console.log(`Sending ${CONCURRENCY} concurrent requests...`);
  for (let i = 1; i <= CONCURRENCY; i++) {
    requests.push(sendRequest(i));
  }
  await Promise.all(requests);

  console.log("\n--- Test Summary ---");
  console.log(`Total requests: ${CONCURRENCY}`);
  console.log(`Success: ${successCount}`);
  console.log(`Locked: ${lockedCount}`);
  console.log(`Other errors: ${otherCount}`);
}

main();
