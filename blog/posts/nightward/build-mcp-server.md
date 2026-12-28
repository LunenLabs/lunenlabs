---
title: 파이썬으로 MCP 서버 만들기
summary: AI 에이전트가 도구를 쓰게 하는 MCP 서버를 만드는 법과, 에이전트에게 주지 말아야 할 권한을 정한 기준을 설명합니다.
date: 2026-12-28
type: ai
tags: mcp, ai-agent, python
order: 1
---
MCP(Model Context Protocol)는 AI 에이전트가 바깥 도구를 쓰는 표준 방식입니다. MCP 서버를 하나 만들면 Claude Code처럼 MCP를 지원하는 여러 프로그램에서 같은 도구를 쓸 수 있습니다.

nightward는 AI가 코드를 고칠 때 함께 바뀐 동작을 찾아내고, 사람이 승인하기 전에는 통과시키지 않는 도구입니다. 여기에 MCP 서버를 붙이면서 배운 것을 적습니다.

## 가장 작은 서버

파이썬 SDK를 설치하고 함수에 이름을 붙여 등록하면 됩니다.

```bash
pip install mcp
```

```python
from mcp.server.fastmcp import FastMCP   # SDK 1.x

server = FastMCP("my-tools")

@server.tool()
def count_lines(path: str) -> dict:
    """텍스트 파일의 줄 수를 센다. path: 프로젝트 폴더 기준 파일 경로."""
    with open(path, encoding="utf-8") as f:
        return {"path": path, "lines": sum(1 for _ in f)}

if __name__ == "__main__":
    server.run()   # 기본값은 stdio
```

`stdio` 방식에서는 에이전트가 이 프로그램을 직접 실행하고 표준 입출력으로 대화합니다. 포트를 열지 않으므로 내 컴퓨터에서 쓰는 도구는 이 방식이면 충분합니다.

> stdio 서버에서는 `print()`로 로그를 남기면 안 됩니다. 표준 출력은 대화에 쓰는 통로라서 다른 글자가 섞이면 연결이 깨집니다. 로그는 표준 오류로 보내세요.

## 클라이언트에 등록하기

Claude Code에서는 프로젝트 폴더에서 한 줄로 등록합니다.

```bash
claude mcp add nightward -- nightward mcp
```

다른 프로그램은 대부분 JSON 설정을 씁니다.

```json
{
  "mcpServers": {
    "nightward": {
      "command": "nightward",
      "args": ["mcp"],
      "cwd": "/path/to/project"
    }
  }
}
```

## 도구 설명은 에이전트가 읽는 설명서다

에이전트는 함수의 docstring을 읽고 언제, 어떻게 부를지 정합니다. nightward의 설명에는 다음 내용을 넣었습니다.

- **언제 부르는가:** "코드를 고칠 때마다 부른다. 상태 조회는 마지막 실행 결과만 보여 준다."
- **결과의 뜻과 다음 행동:** `intact`면 끝, `breached`면 코드를 고치거나 사람에게 승인을 부탁한다.
- **할 수 없는 것:** "이 도구로는 승인할 수 없다. 승인은 사람이 명령줄에서 한다."

결과도 긴 문장보다 정해진 값으로 돌려주는 편이 좋습니다. 에이전트가 문장을 해석하다 틀릴 일이 줄어듭니다.

| `boundary` | 뜻 | 에이전트가 할 일 |
|---|---|---|
| `intact` | 승인하지 않은 변경이 없다 | 작업을 끝낸다 |
| `breached` | 승인하지 않은 변경이 있다 | 코드를 고치거나 사람에게 묻는다 |
| `incomplete` | 테스트가 실패했다 | 테스트를 고친다 |
| `stale` | 실행한 뒤 기준이 바뀌었다 | 다시 실행한다 |

## 무엇을 주지 않을지 정하기

nightward의 MCP 도구는 실행(`nightward_run`)과 조회(`nightward_status`) 두 개뿐입니다. 승인 기능은 일부러 넣지 않았습니다. 변경한 쪽이 스스로 승인할 수 있으면 검사는 의미가 없습니다.

```python
# 승인, 거절, 초기화는 일부러 넣지 않았다
_TOOLS = {
    "nightward_run": run_tool,
    "nightward_status": status_tool,
}
```

인자에도 같은 기준을 적용했습니다. 처음에는 기준 파일이 있는 폴더를 자유롭게 넘길 수 있었습니다. 그러면 에이전트가 폴더를 복사해 기준을 고친 뒤 그쪽을 검사해 통과할 수 있습니다. 지금은 사람이 서버를 시작할 때 폴더를 정하고, 다른 폴더를 넘기면 거절합니다.

도구를 만들 때 "에이전트가 목표를 가장 쉽게 이루는 방법이 내가 원하는 방법인가?"를 물어보면 이런 구멍이 보입니다.

## 로직과 서버를 나누기

위의 `run_tool`은 `mcp` 패키지를 전혀 불러오지 않는 평범한 함수입니다. 서버를 만들 때만 불러와 등록합니다.

```python
def build_server():
    try:
        from mcp.server.mcpserver import MCPServer          # SDK 2.x
    except ImportError:
        from mcp.server.fastmcp import FastMCP as MCPServer # SDK 1.x
    server = MCPServer("nightward")
    for name, fn in _TOOLS.items():
        server.tool(name=name)(fn)
    return server
```

좋은 점이 두 가지 있습니다. 서버를 띄우지 않고 함수만 테스트할 수 있고, SDK가 크게 바뀌어도 고칠 곳이 한 군데입니다. 실제로 SDK 2.x에서 클래스 이름이 바뀌었을 때 이 함수만 고쳤습니다. 여기에 실제 stdio 연결로 도구 목록을 확인하는 테스트를 하나 더해 두 버전에서 모두 돌립니다.

다 만들었다면 다른 사람이 `pip install`로 쓸 수 있게 올릴 차례입니다. [토큰 없이 PyPI에 패키지 올리기](/nightward/publish-to-pypi)에서 이어집니다.
