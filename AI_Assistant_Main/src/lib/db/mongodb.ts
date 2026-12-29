// lib/db/mongodb.ts
import { MongoClient, Db } from "mongodb";

if (!process.env.MONGODB_URI) {
  throw new Error("Please define the MONGODB_URI env var");
}

let mongoDb: Db;

export async function getMongoDb() {
  if (!mongoDb) {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("Missing MONGODB_URI");
    const client = new MongoClient(uri);
    await client.connect();
    mongoDb = client.db(process.env.DATABASE_URL || "chat_db");
    await mongoDb
      .collection("conversations")
      .createIndex({ conversationId: 1, "messages.timestamp": 1 });
  }
  return mongoDb;
}
