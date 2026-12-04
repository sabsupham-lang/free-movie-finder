// Refreshes the Supabase session cookie on each navigation and sends signed-out
// visitors to the sign-in page. Data access itself is enforced by the database
// (Row Level Security), not by this redirect.
import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { publicSupabaseConfig } from "@/lib/env";

const PUBLIC = ["/login", "/setup", "/join", "/recover", "/reset", "/auth", "/offline", "/install", "/api"];

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC.some((p) => path === p || path.startsWith(p + "/"));
  const cfg = publicSupabaseConfig();
  if (!cfg) {
    // Not connected to a database yet: everything shows the setup screen.
    return path === "/setup" || path.startsWith("/api") || path === "/offline" ? NextResponse.next() : NextResponse.redirect(new URL("/setup", request.url));
  }
  let response = NextResponse.next({ request });
  const sb = createServerClient(cfg.url, cfg.anonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await sb.auth.getUser();
  if (!data.user && !isPublic) {
    const url = new URL("/login", request.url);
    return NextResponse.redirect(url);
  }
  if (data.user && (path === "/login" || path === "/setup")) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon|apple-icon|manifest.webmanifest|sw.js|robots.txt).*)"],
};
