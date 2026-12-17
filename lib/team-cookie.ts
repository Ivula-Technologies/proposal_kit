import type { NextResponse } from "next/server";

import { WORKSPACE_COOKIE } from "@/lib/workspace";

/** Remembers which workspace to show on this device. */
export function setWorkspaceCookie(response: NextResponse, workspaceId: string) {
  response.cookies.set(WORKSPACE_COOKIE, workspaceId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return response;
}
