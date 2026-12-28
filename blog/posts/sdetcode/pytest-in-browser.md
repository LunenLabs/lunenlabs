---
title: 서버 없이 브라우저에서 pytest 실행하기
summary: Pyodide와 Web Worker로 사용자의 테스트 코드를 브라우저 안에서 돌리는 방법과, 모듈 캐시와 무한 반복에서 조심할 점을 설명합니다.
date: 2026-12-28
type: testing
tags: pytest, pyodide, python
order: 2
---
SDET Code는 테스트 코드를 직접 써 보며 훈련하는 플랫폼입니다. 제출 버튼을 누를 때마다 사용자의 pytest 코드를 실행해야 합니다. 이 실행을 서버가 아니라 사용자의 브라우저에서 합니다.

## 왜 브라우저인가

처음 떠오르는 방법은 서버에서 컨테이너를 띄워 실행하는 것입니다. 안전하게 만들 수 있지만, 사용자가 늘면 서버 비용이 늘고 순서를 기다려야 합니다.

Pyodide는 Python을 WebAssembly로 옮긴 것입니다. 브라우저 안에서 진짜 CPython이 돌고, pytest도 설치됩니다.

| | 브라우저 (Pyodide) | 서버 컨테이너 |
|---|---|---|
| 서버 부담 | 없음 | 실행할 때마다 생김 |
| 처음 실행 | 내려받는 동안 기다림 | 빠름 |
| 두 번째부터 | 네트워크를 거치지 않음 | 요청마다 네트워크를 거침 |
| 위험한 코드 | 브라우저 샌드박스 안에 머묾 | 직접 막아야 함 |
| 할 수 없는 것 | `subprocess`, `multiprocessing` | 거의 없음 |

함수 하나를 시험하는 문제에는 브라우저가 잘 맞습니다. 데이터베이스까지 쓰는 실습은 [따로 둔 실행 서버](/sdetcode/aws-runner-web-terminal)에서 합니다.

## Web Worker에서 불러오기

Python 코드를 화면과 같은 스레드에서 실행하면 끝날 때까지 화면이 멈춥니다. 그래서 Web Worker 안에서 실행합니다.

```javascript
// public/workers/pyodide.worker.js
const CDN = 'https://cdn.jsdelivr.net/pyodide/v0.29.0/full/';
let pyodide = null;

async function init() {
  importScripts(CDN + 'pyodide.js');
  pyodide = await loadPyodide({ indexURL: CDN });

  await pyodide.loadPackage('micropip');
  const micropip = pyodide.pyimport('micropip');
  await micropip.install('pytest');
}
```

Worker 파일은 Next.js의 `public` 폴더에 둡니다. 번들러가 손대지 않으므로 `importScripts`가 그대로 동작합니다. 대신 파일 이름에 버전이 붙지 않습니다. 내용을 바꾸면 `new Worker('/workers/pyodide.worker.js?v=2')`처럼 주소의 숫자를 올려 브라우저가 예전 파일을 쓰지 않게 합니다.

## pytest 실행하기

Pyodide에는 가상 파일 시스템이 있습니다. 시험할 코드와 테스트 코드를 파일로 쓰고, 보통의 Python처럼 pytest를 부릅니다.

```javascript
pyodide.FS.writeFile('/home/pyodide/target.py', targetCode);
pyodide.FS.writeFile('/home/pyodide/test_submission.py', testCode);
```

```python
import os, sys
from io import StringIO

os.chdir('/home/pyodide')

# 앞에서 불러온 모듈을 지운다
for name in ('target', 'test_submission'):
    sys.modules.pop(name, None)

backup, sys.stdout = sys.stdout, StringIO()
try:
    import pytest
    exit_code = pytest.main(
        ['-v', '--tb=short', '-p', 'no:cacheprovider', 'test_submission.py']
    )
finally:
    output, sys.stdout = sys.stdout.getvalue(), backup
```

> `sys.modules`를 지우는 부분을 빠뜨리면 결과가 조용히 틀립니다. Python은 한 번 불러온 모듈을 기억하므로, `target.py`를 새로 써도 테스트는 예전 코드를 시험합니다.

서버라면 실행할 때마다 프로세스가 새로 뜨기 때문에 만나지 않는 문제입니다. 브라우저에서는 Python 하나가 계속 살아 있어서 생깁니다. [일부러 고장 낸 코드를 차례로 시험하는 채점](/sdetcode/mutation-testing)에서는 특히 중요합니다.

## 화면과 Worker가 이야기하는 법

Worker와는 메시지로만 주고받습니다. 답이 어느 요청의 것인지 알 수 있게 요청마다 번호를 붙이고, 화면 쪽에서 Promise로 감쌉니다.

```typescript
function send<T>(request: WorkerRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    pending.set(request.id, { resolve, reject });
    worker.postMessage(request);
  });
}

worker.onmessage = ({ data }) => {
  if (data.type === 'progress') return showProgress(data.payload);
  const waiting = pending.get(data.id);
  pending.delete(data.id);
  if (data.type === 'error') waiting?.reject(new Error(data.payload.message));
  else waiting?.resolve(data.payload.data);
};
```

처음 불러올 때는 몇 단계를 거치므로 "런타임 준비 중", "pytest 설치 중" 같은 진행 메시지도 보냅니다. 기다리는 이유를 보여 주는 것만으로 느낌이 많이 다릅니다.

## 무한 반복 멈추기

사용자가 `while True:`를 쓰면 Worker는 끝나지 않습니다. 이때 "그만"이라는 메시지를 보내도 소용이 없습니다. Worker가 Python을 실행하느라 메시지를 읽지 못하기 때문입니다. 밖에서 멈추는 방법은 두 가지입니다.

### 시간이 지나면 Worker를 끝내기

가장 확실한 방법입니다. 6초 안에 답이 없으면 Worker를 끝내고 새로 만듭니다.

```typescript
const timer = setTimeout(() => {
  pending.delete(request.id);
  worker.terminate();
  worker = createWorker();
  reject(new Error('실행 시간이 6초를 넘었습니다. 무한 반복이 있는지 확인해 주세요.'));
}, 6000);
```

어떤 코드든 확실히 멈추지만, 새 Worker는 Pyodide를 처음부터 다시 준비해야 합니다.

### 공유 메모리로 중단 신호 보내기

Pyodide는 공유 메모리의 값을 살피다가 2가 되면 `KeyboardInterrupt`를 일으킵니다. 터미널에서 Ctrl+C를 누른 것과 같고, 준비한 환경이 그대로 남습니다.

```javascript
// 화면
const buffer = new Uint8Array(new SharedArrayBuffer(1));
worker.postMessage({ type: 'setInterruptBuffer', buffer });
buffer[0] = 2; // 멈추고 싶을 때

// Worker: 받아서 Pyodide에 넘겨야 신호가 닿는다
pyodide.setInterruptBuffer(buffer);
```

`SharedArrayBuffer`는 페이지가 다음 두 헤더를 보낼 때만 쓸 수 있습니다.

```text
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

`require-corp` 대신 `credentialless`를 쓰면 CDN에서 받는 파일에 따로 허락 헤더가 없어도 됩니다. 다만 지원하지 않는 브라우저가 있고, 사용자의 코드가 `KeyboardInterrupt`를 잡아 버릴 수도 있습니다. 그래서 SDET Code는 두 방법을 함께 씁니다. 6초가 지나면 먼저 신호를 보내고, 2초 안에 멈추지 않으면 Worker를 끝냅니다.

> pytest는 `KeyboardInterrupt`를 스스로 처리하고 끝납니다. 실패한 테스트 수만 세면 0개라서 통과한 것처럼 보일 수 있습니다. `pytest_keyboard_interrupt` 훅으로 멈췄다는 사실을 따로 적어 두어야 합니다.

## 브라우저가 낸 점수는 믿지 않기

브라우저에서 계산한 결과는 사용자가 고칠 수 있습니다. 연습할 때는 괜찮지만, 순위나 평가에 쓰는 점수라면 서버에서 다시 확인할 수 있어야 합니다. 빠른 답은 브라우저가 주고, 확정은 서버가 하는 식으로 역할을 나눕니다.

## 정리

1. 함수 단위의 pytest는 Pyodide로 브라우저에서 충분히 실행할 수 있습니다.
2. Web Worker에서 돌리고, 요청 번호로 답을 구분합니다.
3. 실행하기 전에 `sys.modules`에서 이전 코드를 지웁니다.
4. 무한 반복은 중단 신호로 멈추고, 듣지 않을 때를 위해 Worker 재시작을 꼭 둡니다.
5. 중요한 점수는 서버에서 다시 확인합니다.
