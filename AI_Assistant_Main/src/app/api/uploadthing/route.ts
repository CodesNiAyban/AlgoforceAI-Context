// app/api/uploadthing/route.ts
import { createRouteHandler } from "uploadthing/next";
import { ourFileRouter } from "./core";

// Exposes GET & POST at `/api/uploadthing`
export const { GET, POST } = createRouteHandler({
  router: ourFileRouter,
});
