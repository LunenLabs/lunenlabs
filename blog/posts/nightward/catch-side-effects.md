---
title: 테스트는 통과했는데 다른 동작이 바뀌었다면
summary: AI가 한 줄을 고치자 배송비와 회원 등급까지 바뀌었습니다. 기대값을 적지 않고 지금 동작을 저장해 두었다가 비교하는 방법과, 승인을 사람에게만 맡기는 이유를 설명합니다.
date: 2026-12-28
type: testing, ai
tags: regression, ai-agent, python
order: 3
---
AI 에이전트에게 A를 고쳐 달라고 하면 B와 C의 동작까지 바뀔 때가 있습니다. B와 C를 확인하는 테스트가 없으면 전체 테스트는 그대로 통과합니다. nightward는 이 문제 때문에 만들었습니다. 저장소에 있는 작은 예제로 어떤 일이 생기는지 보겠습니다.

## 한 줄을 고쳤을 뿐인데

반려동물 용품 가게의 결제 코드입니다. 배송비와 회원 등급을 모두 주문 총액으로 계산합니다. 등급을 정하는 `loyalty_points`도 `shipping_fee`와 같은 모양이라 여기서는 줄였습니다.

```python
TAX_RATE = 0.10
FREE_SHIP_AT = 30.0

def checkout_total(items):
    subtotal = round(sum(i["price"] * i["qty"] for i in items), 2)
    tax = round(subtotal * TAX_RATE, 2)
    return {"subtotal": subtotal, "tax": tax, "total": round(subtotal + tax, 2)}

def shipping_fee(items):
    total = checkout_total(items)["total"]
    free = total >= FREE_SHIP_AT
    return {"fee": 0.0 if free else 3.5, "free_shipping": free}
```

누군가 세율을 `0.10`에서 `0.095`로 고쳤습니다. 27.30달러어치를 담은 장바구니에서는 이렇게 달라집니다.

| 동작 | 고치기 전 | 고친 뒤 |
|---|---|---|
| 결제 금액 | 30.03 | 29.89 |
| 배송비 | 무료 | 3.50 |
| 회원 등급 | silver | bronze |

총액이 무료 배송 기준인 30달러 아래로 내려가면서 세율과 상관없어 보이는 두 가지가 함께 바뀌었습니다.

## 기대값 대신 지금 동작을 저장하기

모든 결과에 기대값을 적어 두면 잡을 수 있지만, 어디가 함께 바뀔지 미리 알아야 합니다. 그래서 기대값을 적는 대신 **지금 코드가 돌려주는 값을 저장**하고, 다음에 실행한 값과 비교합니다. 스냅샷 테스트라고 부르는 방식입니다.

nightward를 설치하면 pytest에서 `behavior`를 쓸 수 있습니다.

```python
from shop import checkout_total, shipping_fee

CART = [
    {"sku": "dog-food", "price": 8.50, "qty": 3},
    {"sku": "leash", "price": 1.80, "qty": 1},
]

def test_checkout_total(behavior):
    behavior("checkout_total", checkout_total(CART), group="billing")

def test_shipping_fee(behavior):
    behavior("shipping_fee", shipping_fee(CART), group="fulfillment")

# loyalty_points도 같은 방법으로 저장한다
```

처음 한 번은 사람이 값을 읽고 승인합니다. 승인한 값은 JSON 파일로 저장되므로 코드와 함께 커밋합니다.

```bash
pip install nightward
nightward init
nightward run .
nightward review          # 저장할 값을 읽어 본다
nightward approve --all
```

첫 승인은 꼼꼼히 봐야 합니다. nightward는 무엇이 옳은지 모르고 **달라졌다는 것만** 압니다. 처음부터 틀린 값을 승인하면 그 값이 기준이 됩니다.

## 바뀐 것을 한 번에 보기

세율을 고친 뒤 pytest만 돌리면 3개가 모두 통과합니다. nightward의 결과는 다릅니다.

```text
Boundary: breached (3 unapproved)
unchanged=0 changed=3 new=0 removed=0

group: billing
  - [CHANGED] checkout_total

group: fulfillment
  - [CHANGED] shipping_fee

group: loyalty
  - [CHANGED] loyalty_points
```

값이 다르다고 그 자리에서 테스트를 실패시키지 않는 데에는 이유가 있습니다. 한 테스트 안의 `assert`는 처음 틀린 곳에서 멈춥니다. 차이를 기록만 하고 끝까지 돌리면 이번 수정의 영향이 어디까지 갔는지 한 번에 볼 수 있습니다.

통과 여부는 `nightward gate`가 종료 코드로 알려 줍니다. 승인하지 않은 변경이 있으면 1이 나오므로 CI에서 병합을 막는 데 그대로 쓸 수 있습니다.

## 승인은 사람만 하기

스냅샷 도구에는 대개 저장한 값을 한꺼번에 새 값으로 바꾸는 옵션이 있습니다. 사람이 고칠 때는 편하지만, 에이전트에게 "테스트를 통과시켜 줘"라고 하면 이 옵션이 가장 빠른 길이 됩니다. 그래서 두 가지를 다르게 했습니다.

- **본 것만 승인됩니다.** `review`로 차이를 보지 않고 `approve`를 실행하면 거절합니다.
- **에이전트용 도구에는 승인이 없습니다.** [MCP 서버](/nightward/build-mcp-server)에는 실행과 조회만 있습니다.

그래도 터미널을 쓸 수 있는 에이전트가 `approve`를 직접 실행하는 것까지 막지는 못합니다. 다만 승인하면 기준 파일이 바뀌고, 그 변경은 PR에 남습니다. 실제로 막는 곳은 GitHub입니다.

```text
# .github/CODEOWNERS
/.nightward/baseline/   @내-팀/승인할-사람
/pyproject.toml         @내-팀/승인할-사람
conftest.py             @내-팀/승인할-사람
```

여기에 main 브랜치의 "Require review from Code Owners"를 켜고, 에이전트에게는 코드 소유자가 아닌 별도 계정을 줍니다. 그러면 기준을 바꾸는 PR은 사람이 승인해야만 병합됩니다. `conftest.py`를 넣은 것은 비교에서 뺄 값을 정하는 규칙이 거기에 있기 때문입니다.

## 이 방법이 못 잡는 것

통과했다는 말은 "**저장해 둔 동작** 가운데 바뀐 것이 없다"는 뜻입니다. 저장하지 않은 동작이 바뀌면 알 수 없습니다. 이 빈틈을 줄이는 방법은 [어떤 테스트도 실행하지 않은 함수 찾기](/nightward/find-unwatched-functions)에 적었습니다.

시각이나 요청 번호처럼 매번 달라지는 값이 있으면 고친 것이 없어도 실패합니다. 이 문제는 [실행할 때마다 달라지는 값 다루기](/nightward/tame-flaky-values)에서 이어집니다.
