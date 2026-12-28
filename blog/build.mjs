// Builds the blog into dist/blog as plain HTML: blog/posts/<project>/<slug>.md -> /<project>/<slug>.
// Runs after `vite build`. Production links start at "/" (blog.lunenlabs.com); every other build
// links under /blog so previews and `npm run blog` work on any host.
import { mkdir, readFile, readdir, writeFile, copyFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { createHighlighter } from "shiki";
import { checkLinks, checkText } from "./checks.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const OUT = join(ROOT, "dist", "blog");
const SITE = "https://blog.lunenlabs.com";
const BASE = process.env.VERCEL_ENV === "production" ? "" : "/blog";
// Vercel Web Analytics counts visits without cookies. Only the live site is counted.
const STATS = process.env.VERCEL_ENV === "production" ? '<script defer src="/_vercel/insights/script.js"></script>\n' : "";
const THEME = "github-dark-default";
const LANGS = ["python", "typescript", "javascript", "tsx", "json", "yaml", "toml", "bash", "ini", "nginx", "text"];

const problems = [];
const projects = JSON.parse(await readFile(join(HERE, "projects.json"), "utf8"));
const types = JSON.parse(await readFile(join(HERE, "types.json"), "utf8"));
const tags = JSON.parse(await readFile(join(HERE, "tags.json"), "utf8"));

const esc = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const url = (path = "") => `${BASE}/${path}`;
const dateKo = (d) => {
  const [y, m, day] = d.split("-").map(Number);
  return `${y}년 ${m}월 ${day}일`;
};

function parsePost(raw, file) {
  const m = raw.replace(/\r\n/g, "\n").match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`${file}: front matter is missing`);
  const meta = Object.fromEntries(
    m[1].split("\n").filter(Boolean).map((l) => {
      const i = l.indexOf(":");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    }),
  );
  for (const k of ["title", "summary", "date"]) if (!meta[k]) throw new Error(`${file}: "${k}" is missing`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) throw new Error(`${file}: date must be YYYY-MM-DD`);
  problems.push(...checkText(raw).map((x) => `${file}: ${x}`));
  // A post without a type or tags is still published; it is only missing from those lists.
  const pick = (field, known, from) => {
    const ids = [...new Set((meta[field] ?? "").split(",").map((x) => x.trim()).filter(Boolean))];
    if (!ids.length) console.warn(`blog: ${file} has no ${field}`);
    for (const id of ids) if (!known.some((x) => x.id === id)) problems.push(`${file}: "${id}" is not in blog/${from} (${field})`);
    return known.filter((x) => ids.includes(x.id));
  };
  return { ...meta, types: pick("type", types, "types.json"), tags: pick("tags", tags, "tags.json"), body: m[2] };
}

const highlighter = await createHighlighter({ themes: [THEME], langs: LANGS });

function render(post) {
  const toc = [];
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth }) {
        const html = this.parser.parseInline(tokens);
        if (depth !== 2) return `<h${depth}>${html}</h${depth}>\n`;
        const id = `s${toc.length + 1}`;
        toc.push({ id, html: html.replace(/<[^>]+>/g, "") });
        return `<h2 id="${id}">${html}</h2>\n`;
      },
      code({ text, lang }) {
        const name = lang || "text";
        if (!LANGS.includes(name)) throw new Error(`${post.file}: unknown code language "${name}"`);
        return highlighter.codeToHtml(text, { lang: name, theme: THEME });
      },
      table(token) {
        const row = (cells, tag) => `<tr>${cells.map((c) => `<${tag}>${this.parser.parseInline(c.tokens)}</${tag}>`).join("")}</tr>`;
        return `<div class="table" tabindex="0"><table><thead>${row(token.header, "th")}</thead><tbody>${token.rows.map((r) => row(r, "td")).join("")}</tbody></table></div>\n`;
      },
      link({ href, tokens }) {
        const out = /^https?:/.test(href) ? ' target="_blank" rel="noopener"' : "";
        // [text](/project/slug) links to another post on this blog
        const to = href.startsWith("/") ? BASE + href : href;
        return `<a href="${esc(to)}"${out}>${this.parser.parseInline(tokens)}</a>`;
      },
    },
  });
  return { html: marked.parse(post.body), toc };
}

function page({ title, description, path, body, type = "website", image, date, noindex, project }) {
  const canonical = `${SITE}/${path}`;
  const img = image ? `https://www.lunenlabs.com${image}` : "https://www.lunenlabs.com/og-image-lunenlabs.png";
  const ld = date && {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    headline: title,
    description,
    datePublished: date,
    inLanguage: "ko",
    mainEntityOfPage: canonical,
    author: { "@type": "Person", name: "LunenLabs", url: "https://www.lunenlabs.com/" },
  };
  const nav = projects
    .map((p) => `<a href="${url(p.id)}"${p.id === project ? ' aria-current="true"' : ""}>${esc(p.name)}</a>`)
    .join("");
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}${path ? " | 루넨랩스 블로그" : ""}</title>
<meta name="description" content="${esc(description)}">
${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${canonical}">`}
<meta property="og:type" content="${type}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${canonical}">
<meta property="og:image" content="${img}">
<meta property="og:site_name" content="루넨랩스 블로그">
<meta property="og:locale" content="ko_KR">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<link rel="alternate" type="application/rss+xml" title="루넨랩스 블로그" href="${url("rss.xml")}">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard/dist/web/variable/pretendardvariable.css">
<link rel="stylesheet" href="/assets/blog/blog.css">
${ld ? `<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, "\\u003c")}</script>` : ""}
${STATS}</head>
<body>
<a class="skip" href="#main">본문으로 건너뛰기</a>
<header class="top"><div class="wrap">
<a class="brand" href="${url()}">루넨랩스 블로그</a>
<nav aria-label="프로젝트">${nav}</nav>
</div></header>
<main id="main">
${body}
</main>
<footer class="foot"><div class="wrap">
<p>개인 프로젝트를 만들면서 배운 것을 적는 곳입니다.</p>
<p>어떤 글이 읽히는지 알기 위해 Vercel Web Analytics로 방문 수를 셉니다. 쿠키는 쓰지 않습니다.</p>
<p><a href="https://www.lunenlabs.com/">루넨랩스 홈</a><a href="${url("rss.xml")}">RSS</a></p>
</div></footer>
</body>
</html>
`;
}

const paint = (p) => `style="--c:${p.color};--on:${p.ink ?? "#fff"}"`;
const icon = (p) => (p.icon ? `<img src="${p.icon}" alt="" width="44" height="44">` : "");
const list = (posts, level) =>
  `<ul class="posts">${posts
    .map(
      (t) => `<li><a href="${url(t.path)}"><h${level}>${esc(t.title)}</h${level}><p>${esc(t.summary)}</p></a><time datetime="${t.date}">${dateKo(t.date)}</time></li>`,
    )
    .join("")}</ul>`;

const typeUrl = (x) => url(`type/${x.id}`);
const typeLinks = (t) => (t.types.length ? `<span class="types">${t.types.map((x) => `<a href="${typeUrl(x)}">${esc(x.name)}</a>`).join("")}</span>` : "");
const tagUrl = (x) => url(`tag/${x.id}`);
const tagLinks = (t) => (t.tags.length ? `<ul class="tags" aria-label="태그">${t.tags.map((x) => `<li><a href="${tagUrl(x)}">#${esc(x.name)}</a></li>`).join("")}</ul>` : "");

// Post cards. On pages that mix projects each one also carries its project's name and color.
const cards = (posts, level, label) =>
  `<ul class="cards">${posts
    .map((t) => {
      const p = projects.find((x) => t.path.startsWith(`${x.id}/`));
      const tag = label ? `<a class="tag" href="${url(p.id)}">${icon(p)}${esc(p.name)}</a>` : "";
      return `<li ${paint(p)}>${tag}<h${level}><a href="${url(t.path)}">${esc(t.title)}</a></h${level}><p>${esc(t.summary)}</p><div class="meta"><time datetime="${t.date}">${dateKo(t.date)}</time>${typeLinks(t)}</div>${tagLinks(t)}</li>`;
    })
    .join("")}</ul>`;

// Newest first. Projects take turns within a day, so one project does not fill the first screen.
const byDayInTurns = (groups) =>
  groups
    .flatMap((posts) => {
      const seen = {};
      return posts.map((t) => ({ t, turn: (seen[t.date] = (seen[t.date] ?? 0) + 1) }));
    })
    .sort((a, b) => b.t.date.localeCompare(a.t.date) || a.turn - b.turn)
    .map((x) => x.t);

for (const p of projects) {
  const dir = join(HERE, "posts", p.id);
  const files = existsSync(dir) ? (await readdir(dir)).filter((f) => f.endsWith(".md")) : [];
  p.posts = [];
  for (const f of files) {
    const slug = f.slice(0, -3);
    if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`${p.id}/${f}: use a-z, 0-9 and - in file names`);
    const post = parsePost(await readFile(join(dir, f), "utf8"), `${p.id}/${f}`);
    p.posts.push({ ...post, slug, file: `${p.id}/${f}`, path: `${p.id}/${slug}` });
  }
  p.posts.sort((a, b) => b.date.localeCompare(a.date) || Number(a.order ?? 99) - Number(b.order ?? 99));
}
for (const d of await readdir(join(HERE, "posts")))
  if (!projects.some((p) => p.id === d)) throw new Error(`blog/posts/${d}: not in projects.json`);

const live = projects.filter((p) => p.posts.length);
const newest = byDayInTurns(live.map((p) => p.posts));
const liveTypes = types.map((x) => ({ ...x, posts: newest.filter((t) => t.types.some((y) => y.id === x.id)) })).filter((x) => x.posts.length);
const liveTags = tags
  .map((x) => ({ ...x, posts: newest.filter((t) => t.tags.some((y) => y.id === x.id)) }))
  .filter((x) => x.posts.length)
  .sort((a, b) => b.posts.length - a.posts.length || a.name.localeCompare(b.name, "ko"));

// The row that switches between all posts and one type.
const typeNav = (current) =>
  `<nav class="pick" aria-label="유형">${[{ name: "전체", posts: newest, href: url() }, ...liveTypes.map((x) => ({ ...x, href: typeUrl(x) }))]
    .map((x) => `<a href="${x.href}"${x.id === current ? ' aria-current="page"' : ""}>${esc(x.name)} <span>${x.posts.length}</span></a>`)
    .join("")}<a class="all-tags" href="${url("tag")}">태그로 찾기</a></nav>`;

// Every link and picture has to exist: a page of this blog, or a file under public/.
const pages = new Set(["/", "/tag", ...liveTypes.map((x) => `/type/${x.id}`), ...liveTags.map((x) => `/tag/${x.id}`), ...projects.flatMap((p) => (p.posts.length ? [`/${p.id}`, ...p.posts.map((t) => `/${t.path}`)] : []))]);
const exists = (path) => pages.has(path) || (/\.\w+$/.test(path) && existsSync(join(ROOT, "public", path)));
for (const t of projects.flatMap((p) => p.posts)) problems.push(...checkLinks(t.body, t.image, exists).map((x) => `${t.file}: ${x}`));
if (problems.length) throw new Error(`blog: fix these before publishing\n${problems.join("\n")}`);

// The matcher in middleware.ts has to be a literal, so check here that it knows every project.
const middleware = await readFile(join(ROOT, "middleware.ts"), "utf8");
const known = projects.map((p) => p.id).join("|");
if (middleware.split(`(${known})`).length !== 3)
  throw new Error(`middleware.ts: both project matchers must list (${known})`);
for (const m of ['"/type/:type([a-z0-9-]+)"', '"/tag"', '"/tag/:tag([a-z0-9-]+)"'])
  if (!middleware.includes(m)) throw new Error(`middleware.ts: the matcher ${m} is missing`);

async function write(path, html) {
  const file = join(OUT, path);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, html);
}

await write(
  "index.html",
  page({
    title: "루넨랩스 블로그",
    description: "댕마실, 폴짝, nightward, 태초, SDET Code, autopayment를 만들면서 배운 개발 방법과 기술 팁을 프로젝트별로 적습니다.",
    path: "",
    body: `<div class="wrap intro"><h1>제품을 만든 방법을<br>프로젝트별로 적습니다</h1>
<p>실제 코드에서 가져온 예제와 만들다가 막혔던 곳을 함께 적습니다.</p></div>
<div class="wrap">${typeNav()}${cards(newest, 2, true)}</div>`,
  }),
);

for (const x of liveTypes)
  await write(
    `type/${x.id}/index.html`,
    page({
      title: `${x.name} 글 모음`,
      description: `${x.what}. 이 유형의 글 ${x.posts.length}편을 모았습니다.`,
      path: `type/${x.id}`,
      body: `<div class="wrap intro"><h1>${esc(x.name)}</h1><p>${esc(x.what)}</p></div>
<div class="wrap">${typeNav(x.id)}${cards(x.posts, 2, true)}</div>`,
    }),
  );

await write(
  "tag/index.html",
  page({
    title: "태그",
    description: `루넨랩스 블로그의 글을 ${liveTags.slice(0, 6).map((x) => x.name).join(", ")} 같은 태그로 찾습니다.`,
    path: "tag",
    body: `<div class="wrap intro"><h1>태그</h1><p>글에 나오는 기술과 주제로 찾습니다.</p></div>
<div class="wrap"><ul class="tags big">${liveTags.map((x) => `<li><a href="${tagUrl(x)}">#${esc(x.name)} <span>${x.posts.length}</span></a></li>`).join("")}</ul></div>`,
  }),
);
for (const x of liveTags)
  await write(
    `tag/${x.id}/index.html`,
    page({
      title: `#${x.name} 글 모음`,
      description: `루넨랩스 블로그에서 ${x.name} 태그가 붙은 글 ${x.posts.length}편: ${x.posts.slice(0, 2).map((t) => t.title).join(", ")}`,
      path: `tag/${x.id}`,
      body: `<div class="wrap intro"><h1>#${esc(x.name)}</h1><p>이 태그가 붙은 글 ${x.posts.length}편입니다. <a href="${url("tag")}">모든 태그 보기</a></p></div>
<div class="wrap">${cards(x.posts, 2, true)}</div>`,
    }),
  );

for (const p of live) {
  const go = p.link ? `<a class="go" href="${p.link}">${esc(p.linkLabel)}</a>` : "";
  await write(
    `${p.id}/index.html`,
    page({
      title: `${p.name} 개발 이야기`,
      description: `${p.what}. ${p.topics}.`,
      path: p.id,
      project: p.id,
      body: `<div class="band" ${paint(p)}><div class="wrap">${icon(p)}<h1>${esc(p.name)}</h1><p>${esc(p.what)}</p>${go}</div></div>
<div class="wrap shelf">${cards(p.posts, 2)}</div>`,
    }),
  );
  for (const t of p.posts) {
    const { html, toc } = render(t);
    const others = p.posts.filter((o) => o !== t);
    await write(
      `${t.path}/index.html`,
      page({
        title: t.title,
        description: t.summary,
        path: t.path,
        type: "article",
        image: t.image,
        date: t.date,
        project: p.id,
        body: `<article ${paint(p)}>
<header class="band"><div class="wrap"><a class="up" href="${url(p.id)}">${icon(p)}${esc(p.name)}</a><h1>${esc(t.title)}</h1><p>${esc(t.summary)}</p><div class="meta"><time datetime="${t.date}">${dateKo(t.date)}</time>${typeLinks(t)}</div>${tagLinks(t)}</div></header>
<div class="wrap read">
<nav class="toc" aria-label="이 글의 차례"><ol>${toc.map((h) => `<li><a href="#${h.id}">${h.html}</a></li>`).join("")}</ol></nav>
<div class="prose">
${html}
</div></div></article>
<aside class="wrap more">${others.length ? `<h2>${esc(p.name)}의 다른 글</h2>${list(others, 3)}` : ""}${go}</aside>`,
      }),
    );
  }
}

await write(
  "404.html",
  page({
    title: "찾는 글이 없습니다",
    description: "주소가 바뀌었거나 없는 글입니다.",
    path: "404",
    noindex: true,
    body: `<div class="wrap intro"><h1>찾는 글이 없습니다</h1><p>주소가 바뀌었거나 없는 글입니다. <a href="${url()}">모든 글 보기</a></p></div>`,
  }),
);

const all = live.flatMap((p) => p.posts);
await write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${["", ...live.map((p) => p.id), ...liveTypes.map((x) => `type/${x.id}`), "tag", ...liveTags.map((x) => `tag/${x.id}`)].map((x) => `<url><loc>${SITE}/${x}</loc></url>`).join("\n")}
${all.map((t) => `<url><loc>${SITE}/${t.path}</loc><lastmod>${t.date}</lastmod></url>`).join("\n")}
</urlset>
`,
);
await write("robots.txt", `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
await write(
  "rss.xml",
  `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>루넨랩스 블로그</title><link>${SITE}/</link><description>제품을 만든 방법을 프로젝트별로 적습니다</description><language>ko</language>
${all
    .map(
      (t) => `<item><title>${esc(t.title)}</title><link>${SITE}/${t.path}</link><guid>${SITE}/${t.path}</guid><description>${esc(t.summary)}</description><pubDate>${new Date(`${t.date}T00:00:00+09:00`).toUTCString()}</pubDate></item>`,
    )
    .join("\n")}
</channel></rss>
`,
);
await mkdir(join(ROOT, "dist", "assets", "blog"), { recursive: true });
await copyFile(join(HERE, "blog.css"), join(ROOT, "dist", "assets", "blog", "blog.css"));
console.log(`blog: ${all.length} posts in ${live.length} projects (links start at "${BASE}/")`);
