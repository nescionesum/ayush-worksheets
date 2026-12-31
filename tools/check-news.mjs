// Checks a Kids Tech Times file before it is committed.
//   node tools/check-news.mjs data/news/sets/2027-01-01.json
// Prints "ok" and exits 0, or lists every problem and exits 1.
import fs from "node:fs";
import { validateNewsSet } from "../worker/src/news.js";

const file = process.argv[2];
if (!file) { console.error("usage: node tools/check-news.mjs <file>"); process.exit(2); }
let set;
try { set = JSON.parse(fs.readFileSync(file, "utf8")); }
catch (e) { console.error(`not valid JSON: ${e.message}`); process.exit(1); }
const name = file.split("/").pop().replace(/\.json$/, "");
const errs = validateNewsSet(set);
if (set && set.date && set.date !== name) errs.push(`date ${set.date} does not match file name ${name}`);
if (errs.length) { for (const e of errs) console.error("- " + e); process.exit(1); }
console.log(`ok: ${set.stories.length} stories`);
