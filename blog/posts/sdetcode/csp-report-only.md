---
title: 서비스를 망가뜨리지 않고 CSP 켜기
summary: 허락하지 않은 스크립트를 막는 보안 헤더 CSP를 보고 전용으로 먼저 켜고, 쏟아지는 신고에서 진짜 문제를 골라낸 과정입니다. nonce와 겹치는 설정에서 겪은 문제도 적습니다.
date: 2026-12-28
type: security
tags: csp, nextjs
order: 7
---
CSP(Content-Security-Policy)는 브라우저에 "이 페이지는 여기 적힌 곳의 스크립트만 실행한다"고 알려 주는 응답 헤더입니다. 공격자가 페이지에 스크립트를 끼워 넣어도 브라우저가 실행하지 않습니다.

문제는 목록에서 하나만 빠뜨려도 멀쩡한 기능이 멈춘다는 점입니다. SDET Code는 브라우저에서 Python을 실행하고 분석 도구와 코드 편집기도 불러오므로 빠뜨리기 쉬웠습니다.

## 막지 않고 신고만 받기

헤더 이름을 `Content-Security-Policy-Report-Only`로 바꾸면 브라우저가 아무것도 막지 않고, 규칙에 어긋난 것을 신고만 합니다.

```typescript
// middleware.ts
const policy = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net",
  "connect-src 'self' https://cdn.jsdelivr.net",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "report-uri /api/v1/csp-report",
].join("; ");

response.headers.set("Content-Security-Policy-Report-Only", policy);
```

브라우저에서 Python을 돌리는 Pyodide는 WebAssembly라서 `'wasm-unsafe-eval'`이 필요합니다. `'unsafe-eval'`보다 허용 범위가 좁습니다.

## 신고를 받는 주소

신고는 브라우저가 자동으로 보냅니다. 로그인 정보를 기대할 수 없으므로 인증 없이 받되, 횟수를 제한합니다.

```python
@router.post("/csp-report", status_code=204)
@limiter.limit("30/minute")
async def receive_csp_report(request: Request) -> Response:
    try:
        body = await request.json()
    except Exception:
        return Response(status_code=204)
    report = body.get("csp-report", body)
    logger.warning("CSP: %s blocked %s",
                   report.get("effective-directive"), report.get("blocked-uri"))
    return Response(status_code=204)
```

누구나 보낼 수 있는 주소이므로 내용은 믿지 않습니다. 기록만 하고, 내용에 따라 다른 동작을 하지 않습니다.

## 내 코드가 아닌 신고가 많다

위험해 보이는 신고는 채팅 알림으로 받았습니다. 곧 알림이 소음이 되었고, 원인을 찾아보니 바깥에서 끼어든 스크립트가 많았습니다.

| 막힌 주소 | 정체 |
|---|---|
| `chrome-extension` | 방문자가 설치한 확장 프로그램 |
| `connect.facebook.net` | 페이스북 앱의 내장 브라우저가 끼워 넣은 스크립트 |
| 광고 추적 주소 | 소셜 링크를 거쳐 들어올 때 붙은 스크립트 |

페이스북 내장 브라우저가 만든 신고만 158건이었습니다. 그래서 알림은 두 번 거릅니다.

1. **위험한 규칙만 봅니다.** `script-src`, `object-src`, `base-uri`, `form-action` 위반만 알립니다. 그림이나 글꼴 위반은 기록만 합니다.
2. **정체를 확인한 주소는 뺍니다.** 하나씩 확인한 뒤 목록에 넣습니다.

두 번째 목록은 조심해서 늘려야 합니다. `inline`을 통째로 빼면 끼워 넣은 스크립트에 대한 신고도 함께 사라집니다. 정식으로 막기 시작할 때는 이 목록부터 다시 봅니다.

## 함정 1: nonce를 넣으면 unsafe-inline이 꺼진다

요청마다 다른 임의의 값(nonce)을 넣고 그 값이 붙은 스크립트만 허용하는 것이 권장 방식입니다. 그래서 두 가지를 함께 적었습니다.

```text
script-src 'self' 'unsafe-inline' 'nonce-abc123'
```

이렇게 쓰면 브라우저는 `'unsafe-inline'`을 무시합니다. nonce가 있으면 더 엄격한 쪽을 따르도록 정해져 있기 때문입니다. nonce를 붙이지 않은 기존 인라인 스크립트가 전부 위반이 되었습니다.

선택은 둘 중 하나입니다. 모든 인라인 스크립트에 nonce를 붙이거나, 준비될 때까지 nonce를 빼야 합니다. SDET Code는 일단 뺐고, 정식으로 막기 전에 모두 붙이는 것을 다음 단계로 남겨 두었습니다. `'unsafe-inline'`이 있는 동안에는 CSP가 끼워 넣은 스크립트를 막지 못합니다.

## 함정 2: 같은 헤더를 두 곳에서 정한다

Next.js에서는 `next.config.ts`와 `middleware.ts` 양쪽에서 헤더를 정할 수 있습니다. 설정 파일에는 허용 주소를 추가했는데 신고가 계속 들어왔습니다. 미들웨어가 정한 값이 그 자리를 차지하고 있었기 때문입니다.

지금 어떤 규칙이 나가는지는 설정 파일이 아니라 응답에서 확인합니다.

```bash
curl -sI https://example.com/ | grep -i content-security-policy
```

앞단의 nginx에서도 헤더를 붙이고 있다면 함께 나옵니다. 막는 헤더가 여러 개면 브라우저는 모두 지켜야 한다고 보므로, 한곳에서만 정하는 편이 안전합니다.

## 정리

1. 보고 전용으로 시작해 무엇이 걸리는지 먼저 봅니다.
2. 신고 주소는 인증 없이 열되 횟수를 제한하고 내용은 믿지 않습니다.
3. 알림은 위험한 규칙만 보내고, 예외 목록은 확인한 것만 넣습니다.
4. nonce와 `'unsafe-inline'`은 함께 쓸 수 없습니다.
5. 규칙은 한곳에서 정하고, 실제 응답 헤더로 확인합니다.
