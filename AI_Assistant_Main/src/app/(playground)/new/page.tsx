// app/some-alias/page.tsx
import { redirect } from "next/navigation";

type SearchParamValue = string | string[] | undefined;

interface PageProps {
  searchParams: Record<string, SearchParamValue>;
}

export default async function Page({ searchParams }: PageProps) {
  // 1) Clone all existing params, preserving multi-values
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(searchParams)) {
    if (typeof value === "undefined") continue;
    if (Array.isArray(value)) {
      for (const v of value) params.append(key, v);
    } else {
      params.set(key, value);
    }
  }

  // 2) Normalize keys you care about
  // Default model only if absent
  if (!params.has("model")) {
    params.set("model", "gpt-4.1");
  }

  // Map `initial` -> `autofix` (only if `autofix` missing)
  const initial = params.get("initial");
  if (initial && !params.has("autofix")) {
    params.set("autofix", initial);
  }
  // Optional: drop `initial` to avoid duplication
  params.delete("initial");

  // 3) Compute target URL (here you’re intentionally funneling to `/`)
  const target = `/?${params.toString()}`;

  // 4) Avoid no-op redirects (compare current vs target)
  // If this file is NOT mounted at `/`, you can safely redirect always.
  // If there's a chance it's at `/`, guard against loops by checking a sentinel:
  const alreadyAtRootWithSameParams =
    typeof window === "undefined" ? false : window.location.search === `?${params.toString()}`;

  if (!alreadyAtRootWithSameParams) {
    redirect(target);
  }

  // In practice redirect() throws; this return is just a type pacifier.
  return null;
}
