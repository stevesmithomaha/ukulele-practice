// Writes data/dedication.json from the DEDICATION_JSON environment variable.
// Used only by the packaging workflow. Does not print the secret.
import { writeFileSync } from "node:fs";

const raw = process.env.DEDICATION_JSON;
if (!raw || !raw.trim()) {
  console.log("No dedication secret set. The public placeholder stays.");
  process.exit(0);
}

let data;
try {
  data = JSON.parse(raw);
} catch {
  console.error("DEDICATION_JSON is not valid JSON.");
  process.exit(1);
}

if (!data || typeof data.message !== "string") {
  console.error("DEDICATION_JSON needs a message string.");
  process.exit(1);
}

writeFileSync("data/dedication.json", `${JSON.stringify(data, null, 2)}\n`);
console.log(data.message.trim() ? "Dedication file written for this build." : "Dedication file written with an empty message.");
