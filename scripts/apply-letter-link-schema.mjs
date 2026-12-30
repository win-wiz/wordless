import { LETTER_LINK_SCHEMA_STATEMENTS } from "../src/lib/letter-link/db-schema.ts";
import { openLetterLinkDb, resolveLetterLinkDbTarget } from "./lib/letter-link-db-target.mjs";

const remote = process.argv.includes("--remote");
const target = resolveLetterLinkDbTarget({ remote });
const db = openLetterLinkDb(target);

try {
  for (const sql of LETTER_LINK_SCHEMA_STATEMENTS) {
    await db.client.execute(sql);
  }
  console.log(`Applied ${LETTER_LINK_SCHEMA_STATEMENTS.length} Letter Links schema statements to ${target.label}`);
} finally {
  await db.close();
}
