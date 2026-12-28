---
title: 토큰 없이 PyPI에 패키지 올리기
summary: pyproject.toml을 쓰는 법부터 GitHub Actions와 Trusted Publishing으로 비밀 토큰 없이 배포하는 방법까지 정리했습니다.
date: 2026-12-28
type: server
tags: pypi, github-actions, secrets, python
order: 2
---
PyPI에 올리면 누구나 `pip install 이름`으로 설치할 수 있습니다. 대신 **한 번 올린 버전 번호는 다시 쓸 수 없습니다.** 잘못 올리면 번호를 올려 새로 내야 합니다. 그래서 nightward의 배포는 자동으로 시작되지 않고, 사람이 두 번 확인해야 끝나게 만들었습니다.

## pyproject.toml 준비하기

```toml
[build-system]
requires = ["setuptools>=68"]
build-backend = "setuptools.build_meta"

[project]
name = "nightward"
dynamic = ["version"]
description = "Regression firewall for AI-driven changes"
readme = "README.md"
license = "MIT"
requires-python = ">=3.10"
dependencies = ["pytest>=7", "typer>=0.9", "rich>=13"]

[project.optional-dependencies]
mcp = ["mcp>=1.0,<3"]

[project.scripts]
nightward = "nightward.cli:app"

[tool.setuptools.dynamic]
version = { attr = "nightward.__version__" }

[tool.setuptools.packages.find]
where = ["src"]
```

- 버전은 코드의 `__version__` 한 곳에만 적고, 패키지 정보가 그 값을 읽게 합니다.
- `optional-dependencies`로 MCP 기능을 나눴습니다. 필요한 사람만 `pip install "nightward[mcp]"`로 설치합니다.
- `project.scripts`가 있으면 설치한 뒤 `nightward` 명령을 바로 쓸 수 있습니다.
- HTML, CSS처럼 파이썬이 아닌 파일은 `[tool.setuptools.package-data]`에 적어야 패키지에 들어갑니다.

## 올리기 전에 내 컴퓨터에서 확인하기

```bash
pip install build twine
python -m build
twine check dist/*
```

그다음 새 가상환경을 만들어 `dist/` 안의 `.whl` 파일을 설치하고, README의 사용법을 저장소 **바깥 폴더에서** 그대로 따라 해 봅니다. 저장소 안에서 하면 설치한 패키지가 아니라 소스 폴더를 불러와서, 빠진 파일이 있어도 모르고 지나갈 수 있습니다.

## Trusted Publishing 설정하기

예전에는 PyPI에서 API 토큰을 만들어 GitHub에 저장했습니다. 토큰이 새면 누구나 내 이름으로 패키지를 올릴 수 있습니다. Trusted Publishing을 쓰면 GitHub Actions가 실행될 때마다 짧은 시간만 쓸 수 있는 권한을 받으므로 보관할 토큰이 없습니다.

아직 PyPI에 없는 프로젝트도 미리 등록할 수 있습니다. PyPI 계정의 Publishing 메뉴에서 pending publisher를 추가하고 다음을 적습니다.

| 항목 | nightward의 값 |
|---|---|
| 프로젝트 이름 | `nightward` |
| 저장소 소유자와 이름 | `LunenLabs` / `nightward` |
| 워크플로 파일 | `release.yml` |
| 환경 이름 | `pypi` |

첫 배포에 성공하면 이 등록이 프로젝트의 정식 배포 설정으로 바뀝니다. pending publisher만으로는 이름이 예약되지 않으니, 등록했다면 첫 배포를 너무 미루지 않는 것이 좋습니다.

GitHub 저장소에서는 Settings의 Environments에 `pypi`를 만들고 **Required reviewers에 자신을 추가**합니다. 그러면 배포 직전에 멈춰서 승인을 기다립니다.

## 배포 워크플로

```yaml
name: release
on:
  workflow_dispatch:      # 사람이 직접 시작할 때만

permissions:
  contents: read

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: actions/setup-python@v7
        with:
          python-version: "3.12"
      - run: pip install build twine
      - run: python -m build
      - run: twine check dist/*
      - name: smoke
        run: |
          pip install dist/*.whl
          test "$(nightward --version)" = "nightward ${GITHUB_REF_NAME#v}"
      - uses: actions/upload-artifact@v7
        with:
          name: dist
          path: dist/

  publish:
    needs: build
    runs-on: ubuntu-latest
    environment: pypi     # 여기서 승인을 기다린다
    permissions:
      id-token: write     # Trusted Publishing에 필요하다
    steps:
      - uses: actions/download-artifact@v8
        with:
          name: dist
          path: dist/
      - uses: pypa/gh-action-pypi-publish@release/v1
```

nightward의 실제 워크플로에는 `build` 앞에 코드 검사와 전체 테스트를 돌리는 작업이 하나 더 있습니다.

`smoke` 단계는 만든 패키지를 실제로 설치해 버전이 태그와 같은지 확인합니다. 태그가 아니라 브랜치에서 실행했거나 버전 올리는 것을 잊었으면 여기서 멈춥니다.

`id-token: write` 권한은 배포하는 작업에만 줍니다. 빌드 중에 실행되는 다른 코드가 배포 권한을 얻지 못하게 하려는 것입니다.

## 배포하는 순서

1. `__version__`과 변경 기록을 고쳐 main에 병합합니다.
2. 태그를 만들어 올립니다.

```bash
git tag -a v0.3.5 -m "nightward 0.3.5"
git push origin v0.3.5
```

3. GitHub Actions에서 `release`를 열고 **그 태그를 골라** 실행합니다.
4. 빌드가 끝나면 결과를 확인하고 `pypi` 환경을 승인합니다.
5. 새 가상환경에서 `pip install nightward`로 설치해 봅니다.

공개 저장소라면 커밋 기록도 함께 공개된다는 점을 잊지 마세요. 처음 공개하기 전에 기록 안에 개인 파일이나 키가 없는지 확인해야 합니다. 파일을 지우는 커밋을 더해도 이전 기록에는 남아 있습니다.

패키지로 만들 도구가 아직 없다면 [파이썬으로 MCP 서버 만들기](/nightward/build-mcp-server)부터 시작해 보세요.
