// types/ai-sdk-react.d.ts
import "@ai-sdk/react";

declare module "@ai-sdk/react" {
  interface Message {
    /** ISO timestamp returned by your API (Prisma createdAt) */
    timestamp: string;
  }
}
