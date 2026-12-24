import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

const PROTECTED_PREFIXES = ["/start", "/dashboard", "/editor", "/settings"];

// A quick cookie check only: pages and API routes check the session itself
// against the database. This just sends signed-out visitors to the login page.
export function middleware(request: NextRequest) {
  const isProtected = PROTECTED_PREFIXES.some((prefix) =>
    request.nextUrl.pathname.startsWith(prefix),
  );
  if (!isProtected) return NextResponse.next();

  if (!getSessionCookie(request, { cookiePrefix: "proposalkit" })) {
    // Behind cPanel's Passenger, request.url says localhost:3000; send people
    // to the public address instead.
    const redirectUrl = new URL(
      "/login",
      process.env.NEXT_PUBLIC_APP_URL || request.url,
    );
    redirectUrl.searchParams.set(
      "next",
      request.nextUrl.pathname + request.nextUrl.search,
    );
    return NextResponse.redirect(redirectUrl);
  }
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/start/:path*",
    "/dashboard/:path*",
    "/editor/:path*",
    "/settings/:path*",
  ],
};
