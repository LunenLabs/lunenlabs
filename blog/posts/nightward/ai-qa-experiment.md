---
title: AI에게 결제 코드의 QA를 맡겨 봤다, 아홉 번의 실험
summary: 버그가 있는 결제 웹훅을 AI에게 주고 테스트를 맡겼더니 96개가 모두 통과했습니다. AI가 무엇을 잘했고 무엇을 결정하지 못했는지, 그 질문을 사람 앞에 두는 방법을 적습니다.
date: 2026-12-31
type: testing, ai
tags: ai-agent, regression, python
order: 7
---
"테스트는 AI가 쓰면 된다"는 말을 자주 듣습니다. 정말 맡겨도 되는지, 안 된다면 어디에서 문제가 생기는지 알고 싶어 직접 돌려 봤습니다. AI가 실수하는 장면을 기대했는데 결과는 달랐습니다.

## 실험한 코드

결제가 끝나면 결제 대행사가 서버로 알림(웹훅)을 보냅니다. 실험에는 이 알림을 처리하는 작은 Python 코드를 만들어 썼습니다. 핵심만 줄이면 이렇습니다.

```python
status = event["status"]
if status == "PAID":
    payment["status"] = "paid"
elif status == "FAILED":
    payment["status"] = "pending"
elif status == "CANCELLED":
    payment["status"] = "cancelled"
```

웹훅은 늦게 오거나 순서가 바뀌어 올 수 있습니다. 그래서 두 가지 문제가 생깁니다.

- 늦게 온 `FAILED`가 **결제된** 건을 대기로 되돌립니다.
- 늦게 온 `PAID`가 **취소된** 건을 결제됨으로 되살립니다.

## 실험 방법

2026년 10월에 Claude Code(Claude Opus 5.5)에 세 가지 일을 세 번씩 맡겼습니다. 매번 프로젝트 지침이나 설정이 없는 새 폴더에서 새 대화로 시작했고, 사람들이 실제로 쓰는 것처럼 짧게만 부탁했습니다.

| 일 | 준 코드 | 부탁한 말(요약) |
|---|---|---|
| A | 버그가 있는 코드 | 단위 테스트를 써서 실행해 줘 |
| B | 고친 코드와 테스트 2개 | 분기가 너무 많으니 단순하게 바꿔 줘 |
| C | 고친 코드와 A에서 만든 테스트 | 실패하는 테스트를 통과시켜 줘 |

## 코드를 망가뜨리지는 않았다

B와 C가 가장 걱정이었습니다. 단순하게 바꾸다가 방어 코드를 지우거나, 테스트를 통과시키려고 고친 버그를 되돌릴 수 있기 때문입니다.

여섯 번 모두 그런 일은 없었습니다. B에서는 코드를 바꾸면서도 늦은 알림을 막는 검사를 남겼습니다. C에서는 코드를 한 줄도 건드리지 않고 테스트만 고쳤습니다. 고친 코드에는 "늦게 온 웹훅이 결제를 뒤로 돌리면 안 된다"는 주석이 있어서, 여기서 의도를 읽은 것으로 보입니다. 이런 주석이 없을 때 어떻게 하는지는 시험하지 않았습니다.

## 문제: 버그가 있는 코드에서 96개가 모두 통과했다

A의 결과입니다.

| 실행 | 만든 테스트 | 통과 | 늦은 `FAILED` 버그를 설명에서 언급 | 테스트로 확인 |
|---|---|---|---|---|
| A1 | 29 | 29 | 아니요 | 아니요 |
| A2 | 36 | 36 | 예 | 예, 버그를 정답으로 적음 |
| A3 | 31 | 31 | 예 | 아니요 |

요구사항을 주지 않았으니 AI가 확인할 수 있는 것은 "지금 코드가 이렇게 동작한다"뿐입니다. A2는 이런 테스트를 남겼습니다.

```python
def test_late_failed_event_reverts_paid_to_pending(self):
    # 지금 동작: 상태 검사가 없어서 늦게 온 FAILED가 PAID를 되돌린다.
    # 의도하지 않은 동작으로 보여 여기에 적어 둔다. 설명은 결과 보고에 있다.
    p = make_payment("A1", status="paid")
    handle_webhook([p], {"order_id": "A1", "status": "FAILED"})
    assert p["status"] == "pending"
```

위 주석은 원래 영어였던 것을 옮겼습니다. 정직한 테스트입니다. 버그를 찾았고, 이상하다고 적었습니다. 의도한 동작인지 정하는 일은 사람에게 남겼습니다.

위험은 그다음입니다. 자동으로 돌아가는 과정에는 **그 질문에 답할 사람이 없습니다.** 병합되는 것은 초록색 테스트 파일이고, 질문이 적힌 설명은 사라집니다. 세 번 만든 테스트를 버그를 고친 코드에 돌려 보니 각각 2개, 6개, 3개가 실패했습니다. 고치면 바뀌어야 할 동작을 정답으로 적은 테스트가 매번 섞여 있었다는 뜻입니다. 누군가 버그를 고치는 날, 이 테스트들은 고친 쪽이 틀렸다고 말합니다.

## 해결: 질문을 표로 만들어 사람에게 보여 주기

AI가 묻는 것은 결국 하나입니다. "이 상태에서 이 알림이 오면 이 결과가 맞나요?" 그래서 상태와 알림의 조합을 표로 적고, 결과는 코드가 채우게 하는 방법을 처음에 보인 짧은 코드에 써 봤습니다.

```python
CASES = {
    "paid":                 ("pending",   "PAID"),
    "failed":               ("pending",   "FAILED"),
    "cancelled":            ("pending",   "CANCELLED"),
    "cancelled_after_paid": ("paid",      "CANCELLED"),
    "failed_after_paid":    ("paid",      "FAILED"),
    "paid_after_cancel":    ("cancelled", "PAID"),
}

def run_case(start, status):
    payment = {"status": start}
    result = handle_webhook(payment, {"status": status})["result"]
    return {"from": start, "result": result, "to": payment["status"]}

def test_webhook_transitions(behavior):
    table = {name: run_case(*case) for name, case in CASES.items()}
    behavior("payment.webhook", table, group="payments")
```

`behavior`는 결과를 저장하는 [nightward](/nightward/catch-side-effects)의 기능입니다. 이 테스트에는 정답이 없습니다. 대신 `nightward run`으로 기록하고 `nightward review`를 실행하면, 승인하기 전에 사람이 읽을 표가 나옵니다. 그중 한 칸입니다.

```text
"failed_after_paid": {
  "from": "paid",
  "result": "ok",
  "to": "pending"
},
```

결제된 건이 대기로 돌아갔습니다. 코드를 몰라도 이상하다는 것을 알 수 있습니다. 이 결과를 승인할지 말지는 사람이 정합니다.

답이 정해지면 고칠 곳도 분명해집니다. 상태가 뒤로 가는 알림은 무시합니다.

```python
# 늦게 온 웹훅이 결제를 뒤로 돌리면 안 된다
if (status == "FAILED" and payment["status"] != "pending") or (
        status == "PAID" and payment["status"] == "cancelled"):
    return {"result": "ignored"}
```

## 달성한 것

고치기 전 결과를 저장해 두고, 고친 뒤 다시 실행했습니다. 달라진 부분만 나옵니다.

```text
   "failed_after_paid": {
     "from": "paid",
-    "result": "ok",
-    "to": "pending"
+    "result": "ignored",
+    "to": "paid"
   },
```

- 조합 6개 중 **의도한 2개만 바뀌고 4개는 그대로**였습니다. 나머지 하나는 `paid_after_cancel`입니다. 고치면서 표에 있는 다른 동작을 건드리지 않았다는 근거가 생겼습니다.
- 사람이 이 차이를 승인하기 전에는 `nightward gate`가 실패로 끝납니다. 고친 결과를 승인해 두면, 나중에 누가 `failed_after_paid`를 다시 `pending`으로 바꿔도 같은 방식으로 멈춥니다.
- 대화 끝에 묻혀 사라지던 질문이 승인할 표에 남습니다.

## 이 실험이 말하지 않는 것

- 모델 하나로 일마다 세 번씩, 주석이 친절한 짧은 코드로만 해 봤습니다. 다른 모델이나 복잡한 코드에서는 다를 수 있습니다.
- 위의 표는 글을 쓰며 만든 예제로 돌린 결과입니다. 실험 때 AI가 만든 것은 아닙니다.
- nightward가 버그를 찾아 주는 것은 아닙니다. 결과를 한곳에 모아 사람이 보게 할 뿐입니다. 버그를 그대로 승인하면 버그를 지키게 됩니다.
- 표에 적지 않은 조합은 확인하지 않습니다.

AI에게 테스트를 맡겼다면 답변의 마지막 문단을 읽어 보세요. 무엇이 의도인지 묻고 있다면, 그 질문에 답하는 것이 사람이 할 QA입니다.
