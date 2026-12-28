import { useState, useEffect } from "react";
import { BLOG_SITE } from "../data/links";

export default function Header() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  return (
    <header
      className={`fixed top-0 inset-x-0 z-50 transition-all duration-300 ${
        scrolled
          ? "bg-white/85 backdrop-blur-md border-b border-line"
          : "bg-transparent"
      }`}
    >
      <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between">
        <a href="/" className="flex items-center gap-2 group">
          <span
            className="w-8 h-8 rounded-full bg-gradient-to-br from-navy to-aqua"
            aria-hidden
          />
          <span
            className={`font-semibold tracking-tight ${
              scrolled ? "text-navy" : "text-white"
            }`}
          >
            LunenLabs
          </span>
        </a>
        <nav className="hidden md:flex items-center gap-7 text-sm">
          {[
            { id: "about", label: "소개" },
            { id: "track-apps", label: "앱" },
            { id: "track-quality", label: "개발 도구" },
            { id: "track-games", label: "게임" },
            { id: "faq", label: "FAQ" },
          ].map((it) => (
            <button
              key={it.id}
              onClick={() => scrollTo(it.id)}
              className={`transition-colors ${
                scrolled ? "text-mist hover:text-navy" : "text-white/85 hover:text-white"
              }`}
            >
              {it.label}
            </button>
          ))}
          <a
            href={BLOG_SITE}
            className="px-4 py-1.5 rounded-full bg-aqua text-navy-deep font-semibold hover:bg-aqua-light transition-colors"
          >
            블로그
          </a>
        </nav>
        <div className="md:hidden flex items-center gap-2">
          <a
            href={BLOG_SITE}
            className={`px-3.5 py-1.5 rounded-full border font-semibold text-xs ${
              scrolled ? "border-navy/30 text-navy" : "border-white/40 text-white"
            }`}
          >
            블로그
          </a>
          <button
            onClick={() => scrollTo("products")}
            className="px-3.5 py-1.5 rounded-full bg-aqua text-navy-deep font-semibold text-xs"
          >
            제품 보기
          </button>
        </div>
      </div>
    </header>
  );
}
