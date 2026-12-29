// lib/role.ts
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

export const checkRole = async (role: "admin" | "user" | "janus") => {
  const { sessionClaims } = await auth();
  const userRole = (sessionClaims?.role ?? "") + "";
  return userRole.toLowerCase().trim() === role.toLowerCase().trim();
};

/* ────────────────────────────────────────────────────────── */
/*  Utility guard: reject request if caller is not an admin  */
/* ────────────────────────────────────────────────────────── */
export const rejectIfNotAdmin = async () => {
  const { sessionClaims } = await auth();
  const role = ((sessionClaims?.role ?? "") as string).toLowerCase().trim();

  if (role !== "admin") {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  return null; // caller is an admin → continue
};
