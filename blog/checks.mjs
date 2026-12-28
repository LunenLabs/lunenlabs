// What a post must pass before it is published. build.mjs stops on any problem found here.
// Posts are written from private repositories and go live without another read, so a false alarm is
// cheaper than a leak: reword the post, or widen the exception below when it is plainly safe.
import { marked } from "marked";

const SAFE_IP = /^(?:127\.|0\.0\.0\.0$|255\.|192\.0\.2\.|198\.51\.100\.|203\.0\.113\.|169\.254\.169\.254$|1\.1\.1\.1$|8\.8\.(?:8\.8|4\.4)$)/;
const SAFE_MAIL = /@(?:[\w-]+\.)*example\.(?:com|org|net)$/i;

// [pattern, what it is, optional test that says a match is fine]
const PRIVATE = [
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, "AWS access key"],
  [/\b(?:sk-(?:ant-|proj-)|gh[pousr]_|github_pat_|pypi-|npm_|xox[abeprs]-|glpat-|whsec_|[sr]k_live_)[A-Za-z0-9_-]{8,}/g, "API token"],
  [/\bsk-[A-Za-z0-9]{20,}/g, "API token"],
  [/\bAIza[\w-]{30,}/g, "Google API key"],
  [/\beyJ[\w-]{10,}\.eyJ[\w-]{10,}/g, "signed token (JWT)"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/g, "private key"],
  [/\b\w*(?:secret|token|passw(?:or)?d|api_?key)\w*["']?\s*[:=]\s*["']?(?=[\w+/-]*\d)[\w+/-]{20,}/gi, "secret value"],
  [/\b[a-z][a-z0-9+]*:\/\/[^\s:/@"'`]+:[^\s@/"'`${}<>]+@/gi, "address with a password in it"],
  [/\b(?:i|sg|vpc|subnet|ami|vol|eni|snap)-(?:[0-9a-f]{17}|[0-9a-f]{8})\b/g, "AWS resource id"],
  [/\barn:aws[\w-]*:[^\s"'`]*:\d{12}:/g, "AWS account number"],
  [/(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/g, "IP address", (m) => SAFE_IP.test(m)],
  [/\b(?:[a-z0-9-]+\.)+(?:internal|corp|lan|intranet)\b/gi, "internal host name"],
  [/\b[\w.-]+\.(?:rds|elb|compute(?:-1)?|cache|elasticache)\.amazonaws\.com\b|\b[\w-]+\.trycloudflare\.com\b/gi, "server host name"],
  [/[\w.+-]+@(?:[\w-]+\.)+[a-z]{2,}\b/gi, "email address", (m) => SAFE_MAIL.test(m)],
  [/\b[A-Za-z]:\\Users\\|\/Users\/\w|\/home\/(?:ubuntu|ssm-user|ec2-user)\b/g, "home folder path"],
];

// LunenLabs is a personal project, and posts say so.
const SELF = "(?:루넨랩스|LunenLabs)";
const COMPANY = "(?:회사|기업|스튜디오|사업자|법인|스타트업)";
const WORDING = [
  /(?:우리|저희)\s*(?:회사|기업|스튜디오|법인|스타트업)|(?<![가-힣])당사(?=[는가의에를와])/g,
  new RegExp(`${SELF}[^.!?\\n]{0,30}${COMPANY}|${COMPANY}[^.!?\\n]{0,15}${SELF}`, "gi"),
];

/** Problems in one post's text. Matches are named by line, not printed, so a build log never repeats a secret. */
export function checkText(raw) {
  const found = [];
  const line = (at) => raw.slice(0, at).split("\n").length;
  for (const [re, what, fine] of PRIVATE)
    for (const m of raw.matchAll(re)) if (!fine?.(m[0])) found.push(`line ${line(m.index)}: ${what}`);
  for (const re of WORDING)
    for (const m of raw.matchAll(re)) found.push(`line ${line(m.index)}: "${m[0]}" presents LunenLabs as a company`);
  if (raw.includes("\ufffd")) found.push("broken character");
  return found;
}

/** Links and pictures in a post that lead nowhere. `exists(path)` answers for paths starting with "/". */
export function checkLinks(body, image, exists) {
  const found = [];
  const see = (href) => {
    if (/^(?:https?:\/\/|#)/.test(href)) return;
    if (!href.startsWith("/")) found.push(`link "${href}" must start with / or https://`);
    else if (!exists(href.replace(/[?#].*$/, "").replace(/(?<=.)\/$/, ""))) found.push(`link "${href}" leads nowhere`);
  };
  if (image) see(image);
  marked.walkTokens(marked.lexer(body), (t) => {
    if (t.type === "link" || t.type === "image") see(t.href);
  });
  return found;
}
