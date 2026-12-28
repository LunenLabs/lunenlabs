---
title: AWS 서버의 터미널을 브라우저 화면에 연결하기
summary: 사용자 코드를 실행할 서버를 따로 두고, 그 안의 컨테이너를 WebSocket과 xterm.js로 웹 화면에 잇는 구조를 설명합니다.
date: 2026-12-28
type: server
tags: aws, docker, websocket, nginx
order: 1
---
SDET Code는 QA 엔지니어가 테스트 코드를 직접 써 보며 훈련하는 플랫폼입니다. 데이터베이스까지 다루는 실습을 하려면 사용자마다 실행 환경이 필요하고, 그 환경을 웹 화면에서 조작할 수 있어야 합니다. 정식 출시를 준비하며 만들고 있는 이 구조를 소개합니다.

## 코드를 실행하는 서버를 따로 두기

다른 사람이 쓴 코드를 서비스 서버에서 실행하면, 코드 하나가 전체 서비스와 데이터베이스를 위험하게 만들 수 있습니다. 그래서 AWS EC2 서버를 둘로 나눴습니다.

| 서버 | 하는 일 | 외부에서 접속 |
|---|---|---|
| 웹 서버 | Nginx, Next.js 화면, FastAPI, PostgreSQL, Redis | HTTPS만 허용 |
| 실행 서버 | 사용자 코드를 담은 컨테이너 | 불가, 웹 서버에서 온 요청만 허용 |

두 서버는 같은 VPC 안에서 사설 주소로 통신합니다. 실행 서버의 보안 그룹은 웹 서버의 보안 그룹에서 오는 요청만 받게 합니다. 주소 대신 보안 그룹을 지정하면 서버를 바꿔도 규칙을 고칠 필요가 없습니다.

AWS Lambda도 검토했지만, 처음 실행할 때 기다리는 시간이 있고 Docker를 쓰는 데 제약이 있어 선택하지 않았습니다.

## SSH 포트를 열지 않고 관리하기

서버 관리는 SSH 대신 AWS Systems Manager(SSM)로 합니다. 22번 포트를 열 필요가 없고, 키 파일을 나눠 가질 필요도 없습니다. 접속 권한은 IAM으로 관리합니다.

```bash
aws ssm send-command \
  --instance-ids "$INSTANCE_ID" \
  --document-name "AWS-RunShellScript" \
  --parameters 'commands=["docker compose ps"]' \
  --query 'Command.CommandId' --output text
```

이 명령을 쓰려면 서버에 SSM 에이전트가 실행 중이어야 하고, 서버의 IAM 역할에 `AmazonSSMManagedInstanceCore` 정책이 있어야 합니다.

## 화면에서 컨테이너까지의 길

```text
브라우저 (xterm.js)
   │  wss://  키 입력과 출력
Nginx
   │
FastAPI 웹 서버: 사용자와 세션 확인
   │  ws://   VPC 안에서만
실행 서버: 토큰 확인
   │
docker exec: 컨테이너 안의 셸
```

브라우저는 실행 서버의 주소를 알지 못합니다. 웹 서버가 가운데에서 양쪽을 이어 줍니다.

### 1. 브라우저

터미널 화면은 xterm.js가 그립니다. 키를 누르면 서버로 보내고, 서버에서 온 글자를 화면에 씁니다.

```typescript
const term = new Terminal({ cursorBlink: true, scrollback: 5000 });
term.open(container);

const ws = new WebSocket(url);
term.onData((data) => ws.send(JSON.stringify({ type: 'input', payload: { data } })));
ws.onmessage = (e) => {
  const msg = JSON.parse(e.data);
  if (msg.type === 'stdout') term.write(msg.payload.data);
};
```

Next.js에서는 xterm.js를 `ssr: false`로 불러와야 합니다. 서버에는 브라우저 화면이 없어서 오류가 나기 때문입니다.

### 2. Nginx

WebSocket은 보통의 HTTP 요청으로 시작해 연결을 바꿉니다. Nginx는 이 헤더를 저절로 넘기지 않으므로 직접 적어야 합니다.

```nginx
proxy_http_version 1.1;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade";
proxy_read_timeout 60s;
```

`proxy_read_timeout` 동안 오가는 데이터가 없으면 Nginx가 연결을 끊습니다. 화면에서 30초마다 `ping`을 보내 연결을 유지합니다.

### 3. 웹 서버

양쪽의 데이터를 동시에 전달해야 하므로 작업 두 개를 함께 돌립니다. 한쪽이 끝나면 다른 쪽도 취소합니다.

```python
done, pending = await asyncio.wait(
    [
        asyncio.create_task(client_to_runner()),
        asyncio.create_task(runner_to_client()),
    ],
    return_when=asyncio.FIRST_COMPLETED,
)
for task in pending:
    task.cancel()
```

취소하지 않으면 사용자가 창을 닫은 뒤에도 실행 서버와의 연결이 남습니다.

### 4. 실행 서버

컨테이너 안에 셸을 열고 소켓을 받아 연결합니다.

```python
exec_instance = client.api.exec_create(
    container.id, cmd=["sh"],
    stdin=True, stdout=True, stderr=True, tty=True,
    user="1000:1000", workdir="/workspace",
)
sock = client.api.exec_start(exec_instance["Id"], socket=True, tty=True)
```

Docker 소켓을 읽는 함수는 데이터가 올 때까지 멈춰 있습니다. 비동기 코드에서 그대로 부르면 서버 전체가 멈추므로 `asyncio.to_thread`로 다른 스레드에서 읽습니다.

## 컨테이너를 가두는 설정

사용자가 셸을 쓸 수 있으니 컨테이너 자체를 단단히 제한합니다.

```python
network = client.networks.create(name, driver="bridge", internal=True)  # 인터넷 차단

client.containers.run(
    image,
    network=network.name,
    user="1000:1000",
    read_only=True,
    tmpfs={"/workspace": "size=200m,noexec,nosuid,uid=1000,gid=1000"},
    mem_limit="512m",
    memswap_limit="512m",
    pids_limit=100,
    cap_drop=["ALL"],
    security_opt=["no-new-privileges:true"],
    detach=True,
)
```

- `internal=True`는 컨테이너가 인터넷에 접속하지 못하게 합니다. 서버가 공격이나 채굴에 쓰이는 것을 막는 가장 중요한 설정입니다.
- `memswap_limit`를 `mem_limit`와 같게 해야 스왑으로 제한을 넘지 못합니다.
- `pids_limit`는 프로세스를 끝없이 만드는 코드를 막습니다.
- 모든 컨테이너에는 끝나는 시각이 있고, 시간이 지나면 정리 작업이 지웁니다.

## 끊겼을 때 다시 연결하기

네트워크가 잠깐 끊기면 2초, 4초, 8초로 간격을 늘리며 다섯 번까지 다시 연결합니다. 하지만 인증에 실패했거나 실습 시간이 끝난 경우에는 다시 연결해도 소용이 없습니다. 이런 경우를 4001, 4004, 4010 같은 종료 코드로 구분해, 화면에 이유를 보여 주고 멈춥니다.

## 정리

1. 남의 코드는 서비스와 다른 서버에서 실행합니다.
2. 브라우저와 실행 서버를 직접 연결하지 않고, 가운데에서 사용자를 확인합니다.
3. 컨테이너는 인터넷, 메모리, 프로세스, 시간을 모두 제한합니다.
4. 연결이 끊긴 이유에 따라 다시 연결할지 정합니다.
