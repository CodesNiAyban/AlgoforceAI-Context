// lib/uploadthing/core.ts
import { auth } from "@clerk/nextjs/server";
import { createUploadthing, type FileRouter } from "uploadthing/next";

const f = createUploadthing();

// middleware to enforce auth
async function requireAuth() {
  const { userId } = await auth();
  if (!userId) throw new Error("Unauthorized");
  return { userId };
}

export const ourFileRouter = {
  // images endpoint
  images: f({ image: { maxFileSize: "8MB", maxFileCount: 5 } })
    .middleware(() => requireAuth())
    .onUploadComplete((file) => {
      return { url: file.file.ufsUrl };
    }),

  // all files endpoint (pdf, excel, docx, etc.)
  files: f({
    // Images
    "image/jpeg": { maxFileSize: "32MB", maxFileCount: 10 },
    "image/png": { maxFileSize: "32MB", maxFileCount: 10 },
    "image/gif": { maxFileSize: "32MB", maxFileCount: 10 },
    "image/webp": { maxFileSize: "32MB", maxFileCount: 10 },
    "image/bmp": { maxFileSize: "32MB", maxFileCount: 10 },
    "image/tiff": { maxFileSize: "32MB", maxFileCount: 10 },
    "image/svg+xml": { maxFileSize: "32MB", maxFileCount: 10 },
    // Audio (using 'as any' for types not in UploadThing)
    "audio/mpeg": { maxFileSize: "32MB", maxFileCount: 10 }, // .mp3
    "audio/mp4": { maxFileSize: "32MB", maxFileCount: 10 }, // .mp4 audio
    "audio/webm": { maxFileSize: "32MB", maxFileCount: 10 },
    "audio/ogg": { maxFileSize: "32MB", maxFileCount: 10 },

    // Video
    "video/mp4": { maxFileSize: "32MB", maxFileCount: 10 },
    "video/mpeg": { maxFileSize: "32MB", maxFileCount: 10 },
    "video/quicktime": { maxFileSize: "32MB", maxFileCount: 10 },
    "video/webm": { maxFileSize: "32MB", maxFileCount: 10 },
    // Documents
    "application/pdf": { maxFileSize: "32MB", maxFileCount: 10 },
    "application/msword": { maxFileSize: "32MB", maxFileCount: 10 },
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
      maxFileSize: "32MB",
      maxFileCount: 10,
    },
    "application/vnd.ms-excel": { maxFileSize: "32MB", maxFileCount: 10 },
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
      maxFileSize: "32MB",
      maxFileCount: 10,
    },
    "application/vnd.ms-powerpoint": { maxFileSize: "32MB", maxFileCount: 10 },
    "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      { maxFileSize: "32MB", maxFileCount: 10 },
    "text/plain": { maxFileSize: "32MB", maxFileCount: 10 },
    "text/csv": { maxFileSize: "32MB", maxFileCount: 10 },
    // Archives
    "application/zip": { maxFileSize: "32MB", maxFileCount: 10 },
    "application/x-rar-compressed": { maxFileSize: "32MB", maxFileCount: 10 },
    // Fallback
    "application/octet-stream": { maxFileSize: "32MB", maxFileCount: 10 },
  })
    .middleware(() => requireAuth())
    .onUploadComplete((file) => {
      return { url: file.file.ufsUrl };
    }),
} satisfies FileRouter;

export type OurFileRouter = typeof ourFileRouter;
