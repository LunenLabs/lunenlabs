---
title: 어떤 테스트도 실행하지 않은 함수 찾기
summary: 파이썬의 sys.setprofile과 ast만으로 테스트 중에 한 번도 불리지 않은 함수를 찾는 도구를 만듭니다. 장식자와 스레드에서 틀리기 쉬운 곳도 함께 다룹니다.
date: 2026-12-28
type: testing
tags: coverage, ast, python
order: 6
---
테스트가 모두 통과했다는 말은 테스트가 3개일 때나 300개일 때나 똑같이 보입니다. nightward도 같은 문제가 있었습니다. "바뀐 동작이 없다"고 나와도 그 동작이 전체의 얼마인지 알 수 없었습니다.

그래서 테스트하는 동안 **한 번도 불리지 않은 공개 함수**를 알려 주는 기능을 넣었습니다. 외부 패키지 없이 50줄 정도면 직접 만들 수 있습니다.

## 줄 대신 함수를 세는 이유

줄 단위로 정확히 재려면 coverage.py가 좋은 도구입니다. 하지만 여기서 원한 것은 비율이 아니라 할 일 목록이었습니다. "`refund`를 확인하는 테스트가 없다"는 말은 사람도 에이전트도 바로 알아듣고 움직일 수 있습니다.

만드는 순서는 간단합니다.

1. 테스트하는 동안 불린 함수를 모두 기록합니다.
2. 소스 코드를 읽어 공개 함수 목록을 만듭니다.
3. 목록에서 불린 함수를 뺍니다.

## 불린 함수 기록하기

`sys.setprofile`에 함수를 등록하면 파이썬이 함수를 부를 때마다 알려 줍니다.

```python
import os, sys, threading

class CallRecorder:
    def __init__(self):
        self.codes = set()

    def _profile(self, frame, event, arg):
        if event == "call":
            self.codes.add(frame.f_code)

    def __enter__(self):
        self._previous = sys.getprofile()
        sys.setprofile(self._profile)
        threading.setprofile(self._profile)
        return self

    def __exit__(self, *exc):
        sys.setprofile(self._previous)
        threading.setprofile(None)

    def called(self):
        return {(os.path.realpath(c.co_filename), c.co_name, c.co_firstlineno)
                for c in self.codes}
```

- **기록하는 동안은 일을 최소로 합니다.** 모든 함수 호출마다 실행되므로 여기서는 집합에 넣기만 하고, 파일 경로 계산은 끝난 뒤에 한 번만 합니다.
- **스레드는 따로 등록합니다.** `sys.setprofile`은 지금 스레드에만 적용됩니다. `threading.setprofile`을 함께 불러야 그 뒤에 시작한 스레드도 기록합니다.
- **원래 등록된 함수를 돌려놓습니다.** 한 스레드에는 하나만 등록할 수 있어서, 다른 프로파일러를 쓰고 있었다면 덮어쓴 채로 끝나면 안 됩니다.

## 소스에서 함수 목록 만들기

파일을 `import`하지 않고 `ast`로 읽기만 합니다. 불러오기만 해도 서버에 접속하는 파일이 있을 수 있기 때문입니다.

```python
import ast
from pathlib import Path

FUNC = (ast.FunctionDef, ast.AsyncFunctionDef)

def first_line(node):
    return min([d.lineno for d in node.decorator_list] + [node.lineno])

def public_functions(path):
    tree = ast.parse(Path(path).read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, FUNC) and not node.name.startswith("_"):
            yield node.name, node.name, first_line(node)
        elif isinstance(node, ast.ClassDef) and not node.name.startswith("_"):
            for item in node.body:
                if isinstance(item, FUNC) and not item.name.startswith("_"):
                    yield f"{node.name}.{item.name}", item.name, first_line(item)

def not_called(path, called):
    real = os.path.realpath(path)
    return [shown for shown, name, line in public_functions(path)
            if (real, name, line) not in called]
```

`first_line`이 필요한 이유는 장식자 때문입니다. `@cache`가 붙은 함수에서 `ast`의 `lineno`는 `def`가 있는 줄이고, 실행할 때의 `co_firstlineno`는 첫 장식자가 있는 줄입니다. 그대로 비교하면 장식자가 붙은 함수는 모두 실행되지 않은 것으로 나옵니다.

## 써 보기

```python
import shop

with CallRecorder() as rec:
    shop.shipping(shop.total([10, 5]))
    shop.Cart().add("leash")

print(not_called("shop.py", rec.called()))
# ['cached', 'refund', 'Cart.clear']
```

`refund`와 `Cart.clear`는 정말 부르지 않은 함수입니다. `cached`는 `shop.py` 안에 있는 장식자인데, 기록을 시작하기 전 `import shop`에서 이미 실행되어 목록에 남았습니다. 이런 함수까지 세고 싶다면 기록을 시작한 뒤에 불러와야 합니다.

pytest에 붙일 때는 테스트 하나를 감싸는 `pytest_runtest_protocol` 훅에서 켜고 끕니다. nightward는 결과를 저장하는 테스트에서만 켭니다. 부르기만 하고 결과를 확인하지 않는 테스트까지 세면 확인하고 있다는 착각을 줍니다.

```toml
[tool.nightward]
coverage = "src/app"
```

```text
capture coverage: 1 of 6 public functions in . ran in a capture test
  not run by any capture test (5): shop.py:Cart.add, shop.py:Cart.clear, ...
```

## 파이썬 3.12부터는 더 가벼운 방법이 있다

`setprofile`은 모든 호출에 끼어들기 때문에 테스트가 느려집니다. 파이썬 3.12에 들어온 `sys.monitoring`은 "이 함수는 이제 그만 알려 줘"라고 할 수 있습니다. 처음 한 번만 알면 되는 이 용도에 잘 맞습니다.

```python
import sys

mon, TOOL = sys.monitoring, 4
codes = set()

def on_start(code, offset):
    codes.add(code)
    return mon.DISABLE        # 이 함수는 더 알리지 않는다

mon.use_tool_id(TOOL, "find-unrun")
mon.register_callback(TOOL, mon.events.PY_START, on_start)
mon.set_events(TOOL, mon.events.PY_START)
...                           # 여기서 테스트를 실행한다
mon.set_events(TOOL, 0)
mon.free_tool_id(TOOL)
```

nightward는 파이썬 3.10부터 지원해야 해서 `setprofile`을 골랐습니다. 3.12 이상만 쓴다면 이쪽을 먼저 써 보세요.

## 실행됐다고 확인된 것은 아니다

이 숫자를 점수로 쓰지 않는 것이 중요합니다. 함수가 불렸어도 그 결과를 아무도 확인하지 않았을 수 있습니다. 그래서 nightward는 "보호됨"이 아니라 "테스트 중에 실행됨"이라고만 적고, 통과 여부에도 넣지 않았습니다. 기준 점수를 두면 확인 없이 부르기만 하는 테스트가 늘어나기 쉽습니다.

실행된 코드를 테스트가 제대로 확인하는지 알고 싶다면 코드를 일부러 고장 내 보는 [뮤테이션 테스트](/sdetcode/mutation-testing)가 맞는 방법입니다. 목록에서 찾은 함수의 동작을 저장하는 방법은 [테스트는 통과했는데 다른 동작이 바뀌었다면](/nightward/catch-side-effects)에 있습니다.
