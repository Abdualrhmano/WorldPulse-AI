import { NextResponse, type NextRequest } from "next/server";
import { DEFAULT_LOCALE, LOCALES } from "@/config/app";

/** Locale routing: "/foo" -> "/<locale>/foo" using the Accept-Language header (default English). */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const first = pathname.split("/")[1];
  if ((LOCALES as readonly string[]).includes(first)) return NextResponse.next();
  const accept = req.headers.get("accept-language") ?? "";
  const preferred = accept
    .split(",")
    .map((p) => p.trim().split(";")[0].slice(0, 2).toLowerCase())
    .find((l) => (LOCALES as readonly string[]).includes(l));
  const url = req.nextUrl.clone();
  url.pathname = `/${preferred ?? DEFAULT_LOCALE}${pathname === "/" ? "" : pathname}`;
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!api|_next|.*\\..*).*)"],
};
