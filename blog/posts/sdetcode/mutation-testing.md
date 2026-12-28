---
title: 테스트 코드를 채점하는 방법, 뮤테이션 테스트
summary: 코드를 일부러 고장 내고 테스트가 알아채는지 보는 채점 방식입니다. AST로 고장 낸 코드를 만드는 법과, 채점에서 빼야 할 코드를 가려내는 법을 다룹니다.
date: 2026-12-28
type: testing
tags: mutation-testing, ast, coverage, python
order: 3
---
SDET Code에서 사용자는 기능이 아니라 테스트를 작성합니다. 그러면 테스트가 좋은지 어떻게 점수를 매길까요? 실행된 줄의 비율인 커버리지는 충분하지 않습니다. 아무것도 확인하지 않는 테스트도 커버리지 100%가 나올 수 있기 때문입니다.

## 고장 낸 코드를 알아채는가

뮤테이션 테스트는 정상 코드를 조금 고장 낸 뒤 같은 테스트를 돌립니다. 좋은 테스트라면 실패해야 합니다.

```python
# 정상 코드
def is_adult(age):
    return age >= 19

# 고장 낸 코드 (뮤턴트)
def is_adult(age):
    return age > 19
```

`is_adult(30)`과 `is_adult(5)`만 확인한 테스트는 둘 다 통과시킵니다. `is_adult(19)`를 확인한 테스트만 차이를 잡습니다. 경곗값을 시험했는지가 점수에 그대로 드러납니다.

채점 순서는 다음과 같습니다.

1. 정상 코드에서 테스트가 모두 통과하는지 봅니다. 실패하면 테스트가 틀린 것이므로 0점입니다.
2. 고장 낸 코드마다 테스트를 돌립니다. 하나라도 실패하면 잡은 것입니다.
3. 점수는 `잡은 수 ÷ 전체 수 × 100`입니다.

이 채점은 [브라우저 안에서 실행하는 pytest](/sdetcode/pytest-in-browser)로 돌립니다.

## AST로 고장 내기

글자를 바꾸는 방식으로는 문자열이나 주석 속의 `>`까지 바뀝니다. 그래서 코드를 구문 트리(AST)로 읽어 연산자만 바꿉니다. 바꾸는 규칙은 네 종류입니다.

| 규칙 | 예 |
|---|---|
| 산술 연산 | `+` → `-`, `*` → `/` |
| 비교 연산 | `>=` → `>`, `==` → `!=` |
| 논리 연산 | `and` → `or` |
| 흐름 | `break` → `continue`, 조건 뒤집기 |

```python
import ast, copy

class FlipCompare(ast.NodeTransformer):
    def __init__(self, target):
        self.target, self.seen = target, -1

    def visit_Compare(self, node):
        self.generic_visit(node)
        self.seen += 1
        if self.seen == self.target and isinstance(node.ops[0], ast.GtE):
            node.ops[0] = ast.Gt()
        return node

tree = ast.parse(source)
mutated = FlipCompare(target=0).visit(copy.deepcopy(tree))
ast.fix_missing_locations(mutated)
print(ast.unparse(mutated))
```

지킨 원칙은 세 가지입니다.

- **한 번에 하나만 바꿉니다.** 두 곳을 바꾸면 어느 쪽 때문에 실패했는지 알 수 없고, 서로 효과를 지울 수도 있습니다.
- **트리를 복사해서 바꿉니다.** 원본을 바꾸면 다음 뮤턴트에 앞의 변경이 남습니다.
- **한 줄에서 만드는 수를 제한합니다.** 연산이 많은 한 줄이 점수를 좌우하지 않게 합니다.

## 아무도 잡을 수 없는 뮤턴트

바꿨는데도 하는 일이 똑같은 코드가 생깁니다. 이것을 동등 뮤턴트라고 합니다.

```python
return 2 + 2   # 정상
return 2 * 2   # 바꾼 코드, 결과는 언제나 같다
```

어떤 테스트로도 잡을 수 없으므로 채점에 넣으면 완벽한 테스트도 100점을 받지 못합니다. 두 단계로 걸러냅니다.

### 1단계: 바이트코드 비교

Python이 두 코드를 똑같은 명령으로 바꾼다면 하는 일도 같습니다. 값이 싸고 빠른 검사입니다. 그런데 여기에 함정이 있습니다.

> 명령(`co_code`)만 비교하면 다른 코드를 같다고 판정합니다. 명령에는 상수의 값이나 함수 이름이 아니라 그 번호만 들어 있기 때문입니다.

이 글을 쓰며 Python 3.11에서 시험해 보니, SDET Code 엔진의 판정기에도 이 빈틈이 있었습니다. 지금은 상수와 이름까지 비교하도록 고쳤습니다.

| 정상 | 바꾼 코드 | `co_code`만 비교 | 실제 |
|---|---|---|---|
| `60 * 60` | `60 + 60` | 같음 | 3600과 120 |
| `min(x, 1)` | `max(x, 1)` | 같음 | 다름 |
| `2 + 2` | `2 * 2` | 같음 | 같음 |

`60 * 60`은 Python이 미리 계산해 상수 3600으로 바꿉니다. 그래서 명령은 "저장해 둔 상수를 돌려준다"로 똑같고, 상수의 값만 다릅니다. 쓸 만한 문제가 채점에서 조용히 빠지는 셈입니다. 상수와 이름까지 함께 비교하면 구분됩니다.

```python
import types

def fingerprint(code):
    consts = tuple(
        fingerprint(c) if isinstance(c, types.CodeType)
        else (type(c).__name__, repr(c))
        for c in code.co_consts
    )
    return (code.co_code, code.co_names, code.co_varnames,
            code.co_freevars, consts)

def is_equivalent(original, mutant):
    a = compile(original, "<code>", "exec")
    b = compile(mutant, "<code>", "exec")
    return fingerprint(a) == fingerprint(b)
```

함수 안의 코드는 바깥 코드의 상수로 들어 있으므로 안쪽까지 따라 들어가야 합니다. 타입을 함께 적은 것은 `1`과 `1.0`을 구분하기 위해서입니다.

### 2단계: 남은 것은 AI에게 묻기

바이트코드가 달라도 뜻이 같은 경우가 있습니다. 프로그램으로 완벽하게 가려낼 수 없는 문제라, 테스트를 빠져나간 뮤턴트만 골라 언어 모델에 묻습니다.

```python
class Judgment(BaseModel):
    is_equivalent: bool
    confidence: float = Field(ge=0.0, le=1.0)
    reasoning: str
    counterexample_input: str | None = None
```

- **반례를 요구합니다.** "다르다"고 답하려면 결과가 달라지는 입력을 함께 내야 합니다. 이 입력은 사용자에게 어떤 테스트가 빠졌는지 알려 주는 힌트가 됩니다.
- **실패하면 다르다고 봅니다.** 응답이 깨지거나 호출이 실패하면 "동등하지 않음, 확신 낮음"으로 처리합니다. 오류 때문에 뮤턴트가 채점에서 빠지는 일을 막습니다.
- **AI가 직접 지우지 않습니다.** 확신이 높은 것만 제외 후보로 표시합니다.

## 정리

1. 커버리지는 실행했는지를, 뮤테이션 점수는 확인했는지를 보여 줍니다.
2. 고장은 AST에서 한 번에 하나씩 냅니다.
3. 동등 뮤턴트를 빼야 점수가 공정합니다.
4. 바이트코드를 비교할 때는 상수와 이름까지 봅니다.
5. AI의 판단에는 근거를 요구하고, 실패했을 때의 기본값을 안전한 쪽으로 정합니다.
