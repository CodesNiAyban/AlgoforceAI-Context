// lib/db/pinecone.ts
import { Pinecone } from "@pinecone-database/pinecone";

const apiKey = process.env.PINECONE_API_KEY;
if (!apiKey) throw new Error("PINECONE_API_KEY is not set");

const indexName = process.env.PINECONE_INDEX;
if (!indexName) throw new Error("PINECONE_INDEX is not set");

const namespace = process.env.PINECONE_NAMESPACE;
if (!namespace) throw new Error("PINECONE_NAMESPACE is not set");

const pinecone = new Pinecone({ apiKey });

/**
 * Switching environments:
 *   PINECONE_INDEX=algoforce-ai-assistant
 *   PINECONE_NAMESPACE=embeddings
 * …or…
 *   PINECONE_INDEX=algoforce-ai-assistant-test
 *   PINECONE_NAMESPACE=embeddings_test
 */
export const dataIndex = pinecone.index(indexName).namespace(namespace);
