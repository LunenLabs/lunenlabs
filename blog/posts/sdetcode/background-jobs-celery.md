---
title: 느린 AI 작업을 뒤로 보내기, Celery 재시도와 감시
summary: 채점 결과는 바로 보여 주고 AI 피드백은 뒤에서 만드는 구조입니다. 재시도 간격이 설정대로 늘지 않던 함정과 워커가 멈춘 것을 알아내는 방법을 정리했습니다.
date: 2026-12-28
type: server
tags: celery, llm, python
order: 4
---
SDET Code는 테스트를 채점한 뒤 AI가 부족한 점을 설명해 줍니다. 채점은 금방 끝나지만 AI의 답은 훨씬 오래 걸립니다. 이 시간 동안 사용자를 기다리게 하지 않으려고 AI 작업을 Celery로 넘깁니다.

## 결과와 설명을 나누기

```text
제출 → 채점 결과 저장 → 화면에 점수 표시
              └→ 작업 큐 → 워커가 AI 피드백 생성 → 저장 → 화면에 추가
```

핵심은 순서입니다. 점수를 먼저 저장하고 피드백은 나중에 붙입니다. AI 서비스가 멈춰도 점수는 남습니다. 피드백이 끝내 실패하면 그 사실만 따로 기록하고, 제출의 상태는 건드리지 않습니다.

## 두 번 실행되어도 괜찮게

작업 큐는 같은 작업을 두 번 실행할 수 있습니다. 워커가 중간에 죽거나 사용자가 버튼을 두 번 누르는 경우입니다. 그래서 시작할 때 이미 끝난 일인지 확인합니다.

```python
submission = repo.get_by_id(submission_id)
if submission is None or submission.feedback_json:
    return  # 할 일이 없다
```

AI 호출은 한 번마다 비용이 들기 때문에 이 두 줄이 돈도 아껴 줍니다. 작업에는 제출 전체가 아니라 번호만 넘깁니다. 큐에서 기다리는 동안 내용이 바뀌어도 최신 값을 읽게 됩니다.

## 재시도 간격이 늘지 않는 함정

AI 서비스가 잠깐 불안할 때 모든 작업이 동시에 다시 시도하면 상황이 더 나빠집니다. 그래서 간격을 점점 늘리는 설정을 넣습니다. SDET Code의 작업은 이런 모양이었습니다.

```python
@app.task(bind=True, max_retries=3, default_retry_delay=60,
          retry_backoff=True, retry_jitter=True)
def process(self, submission_id):
    try:
        ...
    except Exception as e:
        raise self.retry(exc=e)
```

간격이 늘어날 것처럼 보이지만 그렇지 않습니다. 이 글을 쓰며 Celery 5.7에서 무작위 요소를 끄고 재 본 결과입니다.

| 방법 | 1번째 | 2번째 | 3번째 |
|---|---|---|---|
| `self.retry()`를 직접 부름 | 60초 | 60초 | 60초 |
| `autoretry_for`에 맡김 | 1초 | 2초 | 4초 |

> `retry_backoff`와 `retry_jitter`는 `autoretry_for`로 자동 재시도할 때만 쓰입니다. `self.retry()`를 직접 부르면 `default_retry_delay`가 그대로 적용됩니다.

직접 부르면서 간격을 늘리려면 계산해서 넘깁니다. SDET Code도 이렇게 고쳤습니다.

```python
import random

delay = min(600, 60 * 2 ** self.request.retries)
raise self.retry(exc=e, countdown=random.uniform(delay / 2, delay))
```

무작위 요소를 넣는 이유는 함께 실패한 작업들이 같은 순간에 다시 몰리지 않게 하기 위해서입니다. 재시도가 모두 끝나면 상태를 실패로 바꿔야 합니다. 그러지 않으면 화면은 "처리 중"에서 영원히 멈춥니다.

## 워커 설정

```python
app.conf.update(
    task_soft_time_limit=240,       # 4분: 예외를 일으켜 정리할 기회를 준다
    task_time_limit=300,            # 5분: 강제로 끝낸다
    worker_prefetch_multiplier=1,   # 한 번에 하나씩만 가져온다
    worker_max_tasks_per_child=50,  # 50개를 처리하면 프로세스를 새로 띄운다
)
```

기본 설정에서 워커는 작업을 여러 개 미리 가져갑니다. 짧은 작업에는 좋지만, 오래 걸리는 작업에서는 다른 워커가 비어 있어도 미리 가져간 작업이 기다리게 됩니다. 그래서 1로 낮췄습니다.

## 워커가 멈춘 것을 알아내기

워커가 멈추면 사이트는 멀쩡해 보입니다. 오류도 없고 큐에 작업만 쌓입니다. 그래서 따로 살핍니다.

> 워커를 감시하는 일을 Celery 작업으로 만들면 안 됩니다. 워커가 멈추면 감시 작업도 함께 멈춥니다.

감시는 APScheduler로 도는 별도의 프로세스가 맡습니다. 30초마다 모든 워커에 신호를 보내고 결과를 Redis에 적습니다.

```python
replies = app.control.inspect(timeout=10).ping() or {}

for name in known_workers:
    if name in replies:
        failures[name] = 0
    else:
        failures[name] += 1

    is_down = failures[name] >= 3
    if is_down and name not in alerted:
        report_down(name)
        alerted.add(name)
    elif not is_down and name in alerted:
        report_recovered(name)
        alerted.discard(name)
```

- **응답하지 않은 워커는 목록에 나오지 않습니다.** `ping`은 답한 워커만 돌려줍니다. 전에 본 워커의 이름을 기억해 두고 비교해야 빠진 것을 알 수 있습니다.
- **세 번 연속으로 답이 없을 때만 멈춘 것으로 봅니다.** 한 번 늦은 것으로 놀라지 않습니다.
- **이미 알린 것은 다시 알리지 않습니다.** 30초마다 같은 알림이 오면 곧 아무도 보지 않게 됩니다.

## 요청 번호 이어 주기

웹 서버와 워커의 기록은 따로 남습니다. 웹 요청에 붙인 번호를 작업의 인자로 함께 넘기고 양쪽 로그에 적으면, 한 번의 제출이 거쳐 간 길을 번호 하나로 찾을 수 있습니다.

## 정리

1. 꼭 필요한 결과를 먼저 저장하고, 느린 작업은 뒤에서 붙입니다.
2. 작업은 두 번 실행되어도 결과가 같게 만듭니다.
3. `self.retry()`를 직접 부르면 `countdown`도 직접 계산합니다.
4. 워커 감시는 워커 바깥에서 합니다.
