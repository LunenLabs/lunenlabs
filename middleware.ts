import { next, rewrite } from "@vercel/functions";

// Static files are served before vercel.json rewrites run, so what a host shows at a path that is
// also a file or folder in dist/ needs a rewrite that happens ahead of the filesystem:
// "/" (dist/index.html is LunenLabs), and on the blog the project paths (dist/nightward, dist/dangmasil
// and dist/poljjak are those products' own pages). blog/build.mjs checks the project list below.
export const config = {
  matcher: [
    "/",
    "/robots.txt",
    "/:project(dangmasil|poljjak|nightward|taecho|sdetcode|autopayment)",
    "/:project(dangmasil|poljjak|nightward|taecho|sdetcode|autopayment)/:slug([a-z0-9-]+)",
    "/type/:type([a-z0-9-]+)",
    "/tag",
    "/tag/:tag([a-z0-9-]+)",
  ],
  runtime: "nodejs",
};

const APP_PAGES: Record<string, string> = {
  "dangmasil.lunenlabs.com": "/dangmasil/index.html",
  "poljjak.lunenlabs.com": "/poljjak/index.html",
};

export default function middleware(request: Request) {
  const host = request.headers.get("host") ?? "";
  const { pathname } = new URL(request.url);
  if (host.startsWith("blog.") || host.startsWith("blog-")) {
    const path = pathname.replace(/\/$/, "");
    const file = path === "/robots.txt" ? path : `${path}/index.html`;
    return rewrite(new URL(`/blog${file}`, request.url));
  }
  const page = pathname === "/" ? APP_PAGES[host] : undefined;
  return page ? rewrite(new URL(page, request.url)) : next();
}
