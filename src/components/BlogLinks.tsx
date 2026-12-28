import projects from "../../blog/projects.json";
import { BLOG_SITE } from "../data/links";

// One card per project on the blog. The list comes from the blog itself, so both stay the same.
export default function BlogLinks() {
  return (
    <section id="blog" className="py-24 sm:py-32 bg-white">
      <div className="max-w-6xl mx-auto px-5 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-6 mb-12">
          <div className="max-w-2xl">
            <h2 className="text-4xl sm:text-5xl font-bold text-navy mb-5 leading-tight">
              만든 과정을 블로그에 적습니다
            </h2>
            <p className="text-mist text-lg leading-relaxed break-keep">
              실제 코드에서 가져온 예제와 만들다가 막혔던 곳을 프로젝트별로 볼 수 있습니다.
            </p>
          </div>
          <a
            href={BLOG_SITE}
            className="px-7 py-3.5 rounded-full bg-navy text-white font-semibold hover:bg-navy-deep transition-colors"
          >
            블로그 보기
          </a>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {projects.map((p) => (
            <a
              key={p.id}
              href={`${BLOG_SITE}${p.id}`}
              className="group rounded-2xl border border-line p-6 hover:border-navy transition-colors"
            >
              <div className="flex items-center gap-3 mb-3">
                {p.icon ? (
                  <img src={p.icon} alt="" width={36} height={36} className="rounded-lg" />
                ) : (
                  <span
                    className="w-9 h-9 rounded-lg"
                    style={{ backgroundColor: p.color }}
                    aria-hidden
                  />
                )}
                <h3 className="text-navy text-lg font-bold group-hover:underline underline-offset-4">
                  {p.name}
                </h3>
              </div>
              <p className="text-mist text-sm leading-relaxed break-keep">{p.topics}</p>
            </a>
          ))}
        </div>
      </div>
    </section>
  );
}
