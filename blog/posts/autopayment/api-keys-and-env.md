---
title: 금융 API의 키와 환경변수 다루기
summary: 증권사 Open API를 연결하며 정한 비밀값 관리 방법과 토큰 재발급, 돈이 움직이는 기능을 일부러 뺀 이유를 적습니다.
date: 2026-12-28
type: security
tags: secrets, mcp, python
order: 1
---
autopayment는 증권사 Open API로 시세와 계좌를 조회하는 개인용 MCP 서버입니다. 이름과 달리 결제나 주문은 하지 않고 **조회만** 합니다. 그래도 키 하나로 금융 계좌를 볼 수 있으므로 비밀값을 다루는 방법부터 정하고 만들었습니다. 여기서 쓴 방법은 결제 API를 연결할 때도 그대로 쓸 수 있습니다.

## 비밀값은 환경변수로, 읽는 곳은 하나로

키를 코드에 적으면 저장소를 볼 수 있는 모든 사람이 키를 갖게 됩니다. 나중에 지워도 커밋 기록에 남습니다. 코드에는 변수 이름만 두고 값은 `.env` 파일이나 서버의 환경변수에서 읽습니다.

```python
import os
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()

def _bool(name: str, default: bool = False) -> bool:
    val = os.getenv(name)
    if val is None:
        return default
    return val.strip().lower() in {"1", "true", "yes", "on"}

@dataclass(frozen=True)
class Settings:
    client_id: str = os.getenv("TOSS_CLIENT_ID", "")
    client_secret: str = os.getenv("TOSS_CLIENT_SECRET", "")
    host: str = os.getenv("MCP_HOST", "127.0.0.1")
    session_gate: bool = _bool("SESSION_GATE", True)

settings = Settings()
```

- 환경변수를 읽는 파일이 하나면 어떤 설정이 있는지 한눈에 보입니다. 다른 파일에서는 `os.getenv`를 쓰지 않습니다.
- `frozen=True`로 실행 중에 값이 바뀌지 않게 합니다.
- 환경변수는 언제나 문자열입니다. `bool("false")`는 `True`이므로 참과 거짓은 직접 해석해야 합니다.
- 비밀값의 기본값은 빈 문자열로 두고, 필요한 순간에 비어 있으면 무엇이 없는지 알려 줍니다.
- 서버 주소의 기본값은 내 컴퓨터에서만 접속되는 `127.0.0.1`입니다. 설정을 잊었을 때 안전한 쪽이 되도록 합니다.

## .env 파일을 지키는 방법

저장소에는 이름과 설명만 적은 `.env.example`을 올리고, 진짜 값이 있는 `.env`는 올리지 않습니다.

```bash
# .env.example
# 증권사 Open API (OAuth2 client credentials)
TOSS_CLIENT_ID=
TOSS_CLIENT_SECRET=
```

`.gitignore`에 적었다고 끝이 아닙니다. 이미 커밋한 파일에는 `.gitignore`가 적용되지 않습니다. 두 가지를 확인하세요.

```bash
git check-ignore .env        # .env가 출력되면 무시되고 있다
git log --all -- .env        # 아무것도 나오지 않아야 한다
```

두 번째 명령에 기록이 나오면 파일을 지우는 것으로는 부족합니다. **키부터 새로 발급받고** 옛 키를 막아야 합니다.

서버에서는 파일을 소유자만 읽을 수 있게 하고, systemd가 읽어 프로그램에 넘기게 합니다.

```bash
chmod 600 /opt/app/.env
```

```ini
[Service]
EnvironmentFile=/opt/app/.env
NoNewPrivileges=true
PrivateTmp=true
```

## 토큰을 한 번만 발급받기

많은 금융 API는 키를 바로 쓰지 않고, 키로 짧은 시간만 쓸 수 있는 토큰을 받게 합니다. 요청할 때마다 새로 받으면 느리고 호출 제한에도 걸립니다. 토큰을 저장해 두고 만료되기 조금 전에 새로 받습니다.

```python
async def _get_token(self, *, force: bool = False) -> str:
    async with self._token_lock:
        now = time.monotonic()
        if not force and self._token and now < self._token_exp - 60:
            return self._token
        body = await self._issue_token()
        self._token = body["access_token"]
        self._token_exp = now + float(body.get("expires_in", 3600))
        return self._token
```

- **잠금이 필요합니다.** 토큰이 없을 때 요청 다섯 개가 동시에 들어오면 토큰도 다섯 번 발급됩니다. 토큰을 하나만 인정하는 API라면 먼저 받은 토큰이 무효가 되어 요청이 실패합니다.
- **만료 60초 전에 새로 받습니다.** 요청이 가는 동안 만료되는 일을 막습니다.
- **`time.monotonic()`을 씁니다.** 컴퓨터의 시계가 바뀌어도 영향을 받지 않습니다.

그래도 서버가 401을 돌려주면 토큰을 강제로 새로 받아 **한 번만** 다시 시도합니다. 계속 반복하면 키가 잘못됐을 때 끝없이 요청을 보내게 됩니다.

> 조회는 다시 보내도 괜찮지만 결제나 주문은 다릅니다. 응답을 못 받았을 뿐 이미 처리됐을 수 있습니다. 돈이 움직이는 요청을 다시 보내려면 같은 요청임을 알려 주는 멱등키를 API가 지원하는지 먼저 확인해야 합니다.

## 없는 기능은 실수로도 실행되지 않는다

이 서버의 도구는 AI가 부릅니다. AI가 잘못 판단해 주문을 넣는 일을 막는 가장 확실한 방법은 주문 기능을 만들지 않는 것입니다. 클라이언트에는 조회 함수만 있고 주문을 만들거나 고치거나 취소하는 함수는 없습니다.

나중에 추가한다면 AI는 주문의 초안만 만들고, 사람이 금액과 대상을 확인한 뒤 승인해야 실행되게 할 생각입니다. 이때 승인은 AI가 부를 수 없는 다른 통로에 있어야 합니다. [nightward의 MCP 서버](/nightward/build-mcp-server)에서 승인 기능을 뺀 것과 같은 이유입니다.

## 비밀번호를 비교하는 방법

조회 화면에 접속할 때 쓰는 토큰은 `==`가 아니라 `secrets.compare_digest`로 비교합니다.

```python
import secrets

ok = secrets.compare_digest(given.encode(), expected.encode())
```

`==`는 다른 글자를 만나면 바로 멈추기 때문에, 걸린 시간을 재어 앞에서부터 몇 글자가 맞았는지 짐작할 여지를 줍니다. 한글처럼 ASCII가 아닌 글자가 들어올 수 있으면 위처럼 바이트로 바꿔 비교해야 오류가 나지 않습니다.

권한도 서버에서 확인합니다. 화면에서 버튼을 숨기는 것은 보기 좋게 하는 일일 뿐이고, 주소를 직접 부르면 막지 못합니다.

## 진짜 계좌 없이 테스트하기

테스트할 때마다 실제 API를 부르면 느리고, 계좌 정보가 테스트 기록에 남습니다. `httpx`의 `MockTransport`를 쓰면 가짜 서버를 끼워 넣을 수 있습니다.

```python
def handler(request: httpx.Request) -> httpx.Response:
    if request.url.path == "/oauth2/token":
        return httpx.Response(200, json={"access_token": "test", "expires_in": 3600})
    return httpx.Response(200, json={"result": []})

client = TossClient(transport=httpx.MockTransport(handler))
```

이 방법으로 토큰을 한 번만 발급받는지, 오류 응답을 제대로 처리하는지 확인합니다.

## 확인 목록

1. 저장소의 커밋 기록에 `.env`가 없는가
2. 비밀값이 비어 있을 때 이유를 알려 주며 멈추는가
3. 로그와 오류 메시지에 키나 토큰이 찍히지 않는가
4. 브라우저로 보내는 코드에 키가 없는가
5. 키가 새었을 때 어디서 새로 발급받는지 알고 있는가
