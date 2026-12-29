// scripts/ingest.ts
import fs from "fs";
import path from "path";
import { parse } from "csv-parse/sync";
import { getEmbedding } from "@/lib/openai";
import { dataIndex } from "@/lib/db/pinecone";

async function ingestFile(account: string, datatype: string) {
  // 1) locate & read the CSV
  const filePath = path.resolve(
    __dirname,
    `../scripts/data/${account}_${datatype}.csv`,
  );
  if (!fs.existsSync(filePath)) {
    console.warn(`⚠️  File not found: ${filePath}`);
    return;
  }
  const csv = fs.readFileSync(filePath, "utf8");
  const records: Record<string, string>[] = parse(csv, {
    columns: true,
    skip_empty_lines: true,
  });

  // 2) batch‐upsert in chunks
  const BATCH_SIZE = 100;
  for (let i = 0; i < records.length; i += BATCH_SIZE) {
    const chunk = records.slice(i, i + BATCH_SIZE);

    // build your vector objects
    const vectors = await Promise.all(
      chunk.map(async (row, idx) => {
        const text = JSON.stringify(row);
        const embedding = await getEmbedding(text);

        return {
          id: `${account}_${datatype}_${i + idx}`, // unique per row
          values: embedding,
          metadata: {
            account,
            datatype,
            ...row,
          },
        };
      }),
    );

    // 3) upsert into Pinecone (pass the array directly)
    await dataIndex.upsert(vectors);
    console.log(
      `→ Upserted ${vectors.length} vectors for ${account}/${datatype}`,
    );
  }
}

async function main() {
  const accounts = [
    "team",
    "office",
    "fund2",
    "fund3",
    "af1",
    "af5",
    "mirrorx1",
    "mirrorx2",
    "mirrorx3",
    "mirrorx4",
  ];
  const types = ["live", "balance", "tradesheet"];

  for (const acct of accounts) {
    for (const dt of types) {
      await ingestFile(acct, dt);
    }
  }

  console.log("✅ All done!");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
