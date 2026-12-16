// Prints the digest messages a user would get, from a JSON array of queued rows
// (url, title, institution, country, level, funded, deadline). For checking the
// Persian layout without Telegram:
//   npx esbuild scripts/preview-digest.ts --bundle --platform=node --outfile=.wrangler/preview.mjs --format=esm
//   node .wrangler/preview.mjs rows.json [instant|daily|weekly]
import { readFileSync } from "node:fs";

import { buildDigest } from "../src/digest";

const [file, mode = "daily"] = process.argv.slice(2);
if (!file) {
  console.error("usage: preview-digest <rows.json> [instant|daily|weekly]");
  process.exit(1);
}
const rows = JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
const today = new Date().toISOString().slice(0, 10);
const items = rows.slice(0, 24);
const messages = buildDigest(mode as "daily", items, Math.max(0, rows.length - 24), today).map((m) => m.text);
console.log(messages.join("\n\n──────── next message ────────\n\n"));
