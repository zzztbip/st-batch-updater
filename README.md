# 실리태번 확장 일괄 업데이트

설치한 확장에 새 버전이 있는지 한 번에 확인하고, 원하는 확장만 골라 업데이트합니다. 변경 내역을 먼저 읽고, 직접 수정한 확장은 자물쇠로 제외할 수 있어요.

> [!IMPORTANT]
> **서버 플러그인과 UI 확장이 모두 필요합니다.** 같은 저장소 주소를 두 번 사용합니다. 서버 플러그인은 Git 작업을 처리하고, UI 확장은 실리태번에 **확장 업데이트** 버튼을 추가합니다.

## 처음 설치하기

**실리태번 서버를 실행하는 기기**를 기준으로 아래에서 한 가지 방법만 선택하세요. 서버를 다시 켠 다음에는 [UI 확장 설치](#ui-확장-설치)까지 진행해야 합니다.

| 사용 환경 | 서버 플러그인 설치 방법 |
| --- | --- |
| Windows PC에서 실리태번 실행 | [Windows · 명령 프롬프트](#windows-명령-프롬프트) |
| 안드로이드 기기에서 직접 실행 | [안드로이드 · Termux](#안드로이드-termux) |
| Mac에서 실리태번 실행 | [macOS · 터미널](#macos-터미널) |
| 아이폰이나 갤럭시로 PC 또는 Mac에 접속 | 서버가 실행 중인 [PC](#windows-명령-프롬프트) 또는 [Mac](#macos-터미널)에만 설치합니다. 휴대폰에는 따로 설치할 프로그램이 없습니다. |
| 다른 사람이 운영하는 서버에 접속 | 서버 관리자에게 플러그인 설치와 활성화를 요청하세요. |

서버 기기에 [Git](https://git-scm.com/downloads)이 필요합니다. `git --version`으로 설치 여부를 확인하세요. 이 플러그인을 위해 따로 `npm install`을 실행할 필요는 없습니다.

> [!CAUTION]
> `enableServerPlugins`는 서버 플러그인 전체에 적용됩니다. 플러그인은 서버가 접근할 수 있는 파일을 읽거나 변경할 수 있으므로 신뢰하는 플러그인만 설치하세요.

### 서버 플러그인 설치

> [!IMPORTANT]
> **플러그인을 설치하는 동안에는 실리태번 서버를 꺼 두세요.** 플러그인 설치와 `config.yaml` 설정을 마친 뒤 서버를 다시 켜고 UI 확장을 설치하세요.

아래 명령어는 **`server.js`와 `config.yaml`이 있는 실리태번 폴더**에서 실행합니다. 설치 명령에 이미 `plugins/`가 포함되어 있으므로 `plugins` 폴더 안으로 들어가지 마세요. 설치가 끝나면 `plugins/st-batch-updater/index.mjs`가 생깁니다.

#### Windows 명령 프롬프트

1. 실리태번 서버가 실행 중인 명령 프롬프트에서 **Ctrl + C**를 눌러 **서버를 종료합니다.** 종료 확인이 나오면 `Y`를 입력합니다. 플러그인을 설치하고 `config.yaml`을 저장할 때까지 서버를 꺼 두세요.
2. 파일 탐색기에서 `Start.bat`이 있는 실리태번 폴더를 엽니다. 주소창에 `cmd`를 입력하고 Enter를 누릅니다.
3. 열린 창에 아래 명령을 붙여넣고 Enter를 누릅니다.

```bat
git clone https://github.com/zzztbip/st-batch-updater.git plugins/st-batch-updater
```

4. 설치가 끝나면 같은 창에서 설정 파일을 엽니다.

```bat
notepad config.yaml
```

5. **Ctrl + F**로 `enableServerPlugins:`를 찾아 아래처럼 설정합니다. 이미 `true`라면 그대로 두고, 항목이 없을 때만 들여쓰기 없이 한 줄을 추가하세요.

```yaml
enableServerPlugins: true
```

6. **Ctrl + S**로 저장하고 메모장을 닫습니다. `Start.bat`을 더블클릭해 서버를 켠 뒤 [UI 확장 설치](#ui-확장-설치)로 이동하세요.

#### 안드로이드 Termux

1. 실리태번 서버가 실행 중인 Termux에서 **Ctrl + C**를 눌러 **서버를 종료합니다.** 화면 키보드 위의 **CTRL**을 누른 다음 **C**를 입력해도 됩니다. 플러그인을 설치하고 `config.yaml`을 저장할 때까지 서버를 꺼 두세요.
2. 홈 폴더에 설치했다면 아래 명령으로 이동합니다. 다른 위치에 설치했다면 평소 서버를 켜는 폴더로 이동하세요.

```sh
cd ~/SillyTavern
```

3. `ls server.js config.yaml`을 입력해 두 파일이 모두 보이는지 확인합니다. 파일을 찾을 수 없다고 나오면 설치 경로부터 확인하세요.
4. Git이나 편집기 nano가 없다면 아래 명령으로 설치합니다.

```sh
pkg install git nano
```

5. 서버 플러그인을 설치합니다.

```sh
git clone https://github.com/zzztbip/st-batch-updater.git plugins/st-batch-updater
```

6. 설정 파일을 엽니다.

```sh
nano config.yaml
```

`enableServerPlugins:`를 찾아 아래처럼 설정합니다. 이미 `true`라면 그대로 두고, 항목이 없을 때만 들여쓰기 없이 한 줄을 추가하세요.

```yaml
enableServerPlugins: true
```

**Ctrl + O → Enter → Ctrl + X** 순서로 저장하고 편집기를 닫습니다.

7. 같은 폴더에서 서버를 다시 실행합니다.

```sh
bash start.sh
```

서버가 켜지면 브라우저에서 실리태번을 새로고침하고 [UI 확장 설치](#ui-확장-설치)로 이동하세요.

#### macOS 터미널

1. 실리태번 서버가 실행 중인 터미널에서 **Control + C**를 눌러 **서버를 종료합니다.** 런처를 사용한다면 런처에서 서버를 종료하세요. 플러그인을 설치하고 `config.yaml`을 저장할 때까지 서버를 꺼 두세요.
2. **Command + Space**를 누르고 ‘터미널’을 검색해 엽니다.
3. `cd`를 입력하고 **공백을 한 칸** 넣습니다. Finder에서 실리태번 폴더를 터미널로 끌어다 놓고 Return을 누릅니다. 홈 폴더에 설치했다면 `cd ~/SillyTavern`을 입력해도 됩니다.
4. `ls server.js config.yaml`로 두 파일이 모두 보이는지 확인하고 아래 명령으로 서버 플러그인을 설치합니다.

```sh
git clone https://github.com/zzztbip/st-batch-updater.git plugins/st-batch-updater
```

5. 설정 파일을 엽니다.

```sh
nano config.yaml
```

`enableServerPlugins:`를 찾아 아래처럼 설정합니다. 이미 `true`라면 그대로 두고, 항목이 없을 때만 들여쓰기 없이 한 줄을 추가하세요.

```yaml
enableServerPlugins: true
```

**Control + O → Return → Control + X** 순서로 저장하고 편집기를 닫습니다.

6. 같은 폴더에서 서버를 다시 실행합니다. 런처를 사용한다면 평소처럼 런처에서 시작하세요.

```sh
bash start.sh
```

서버가 켜지면 브라우저에서 실리태번을 새로고침하고 [UI 확장 설치](#ui-확장-설치)로 이동하세요.

Linux에서도 터미널로 실리태번 폴더에 들어간 뒤 위의 4~6단계를 따르면 됩니다.

### UI 확장 설치

**모든 환경에서 공통으로 진행합니다.** 서버 플러그인 설치에 사용한 저장소 주소를 이번에는 실리태번 화면에 입력합니다.

1. 상단 **퍼즐 아이콘 → 확장 프로그램 설치(Install extension)**를 엽니다.
2. 아래 **주소만** 붙여넣습니다. 브랜치 입력란은 비워 둡니다.

```text
https://github.com/zzztbip/st-batch-updater.git
```

3. **내 계정에만 설치(Install just for me)**를 선택합니다. 설치 버튼이 하나라면 **설치**를 누르세요.
4. 페이지를 새로고침하고 퍼즐 아이콘을 다시 엽니다. **확장 업데이트**를 눌러 설치 목록이 나오면 완료입니다.

개인용 UI 확장은 기본 계정 기준으로 `data/default-user/extensions/st-batch-updater/`에 설치됩니다. 다른 계정은 `default-user` 자리에 해당 계정 폴더명이 들어갑니다. 관리자가 **모든 사용자에게 설치**를 선택한 경우에만 `public/scripts/extensions/third-party/st-batch-updater/`에 설치됩니다. 둘 중 한 곳만 사용하세요.

## 사용 방법

1. **업데이트 확인**을 누릅니다. 기본으로 활성화된 Git 확장이 선택됩니다. 확인 단계에서는 원격 기록만 가져오며, 설치된 확장 코드를 교체하지 않습니다.
2. 새 버전이 있는 확장이 위로 올라오고 자동으로 체크됩니다. **업데이트 (+3)** 같은 표시를 누르면 최근 변경 내역을 최대 5개까지 볼 수 있습니다.
3. 제외할 항목은 체크를 풀고 **선택 업데이트**의 개수를 확인한 뒤 누릅니다. 검색이나 탭으로 가려진 항목도 체크되어 있으면 포함됩니다.
4. 완료 후 **새로고침으로 적용**을 누릅니다. 창만 닫으면 서버에서 작업이 계속됩니다. **중지**를 눌러도 이미 적용된 변경은 되돌아가지 않습니다.

| 기능 | 동작 |
| --- | --- |
| 자물쇠 | 이 도구의 일괄 확인과 업데이트에서 제외합니다. 실리태번 자체 업데이트 설정은 그대로 유지됩니다. |
| 비활성 포함 | 꺼 둔 확장도 목록에 표시합니다. 확인할 항목을 직접 체크하세요. |
| 수동설치 | 직접 복사한 확장도 목록에 표시합니다. Git 기록이 없으면 일괄 업데이트할 수 없습니다. |
| 전원 | 확장을 켜거나 끕니다. 새로고침 후 반영됩니다. |
| 정보 | 저장소, 작성자, 버전과 최근 커밋을 확인합니다. **삭제 확인**까지 누르면 해당 확장 폴더와 직접 수정한 파일도 삭제됩니다. 필요한 파일은 먼저 백업하세요. |

공용 확장 업데이트와 삭제는 관리자만 가능합니다. 이 도구의 일괄 업데이트 대상은 **UI 확장**입니다. 실리태번 본체와 서버 플러그인은 포함되지 않습니다.

## 이 도구 업데이트하기

UI 확장과 서버 플러그인은 각각 설치한 위치에서 업데이트합니다.

1. 실리태번의 **확장 프로그램 관리**에서 **확장 일괄 업데이트**를 업데이트합니다.
2. 서버를 종료하고 `server.js`와 `config.yaml`이 있는 실리태번 폴더에서 아래 명령어를 실행합니다.

```sh
git -C plugins/st-batch-updater pull --ff-only
```

3. 서버를 다시 시작하고 페이지를 새로고침합니다. 서버 플러그인 자동 업데이트를 사용 중이면 시작할 때 이미 최신 버전이 적용될 수 있습니다.

## 문제가 생기면

| 증상 | 확인할 내용 |
| --- | --- |
| `git`을 찾을 수 없다고 나와요. | 서버 기기에 Git을 설치하고 명령 프롬프트와 실리태번 서버를 다시 열어 주세요. |
| `already exists`가 나와요. | 같은 위치에 폴더가 있습니다. 이미 이 저장소에서 설치했다면 [이 도구 업데이트하기](#이-도구-업데이트하기)를 따르세요. |
| 확장 업데이트 버튼이 없어요. | UI 확장이 설치되고 활성화됐는지 확인하고 페이지를 새로고침하세요. 개인용과 공용에 중복 설치했는지도 확인하세요. |
| 버튼은 있는데 서버 플러그인을 찾을 수 없다고 나와요. | `plugins/st-batch-updater/index.mjs`와 같은 위치에 `repository.mjs`가 있는지, `enableServerPlugins: true`를 저장한 후 서버를 재시작했는지 확인하세요. |
| 보류 또는 실패가 떠요. | 해당 표시를 펼쳐 원인을 확인하세요. 로컬 수정 파일이 있거나 Git 기록이 갈라진 경우 자동으로 덮어쓰지 않습니다. 연결 문제를 해결한 뒤에는 **실패만 재시도**를 누르세요. |

## 삭제하기

서버를 종료하고 아래에서 서버 플러그인 폴더와 본인이 설치한 UI 확장 폴더만 삭제한 뒤 서버를 다시 켜세요.

- 서버 플러그인 — `plugins/st-batch-updater/`
- 개인용 UI 확장 — `data/default-user/extensions/st-batch-updater/` (기본 계정 기준)
- 공용 UI 확장 — `public/scripts/extensions/third-party/st-batch-updater/` (모든 사용자에게 설치한 경우)

다른 서버 플러그인을 사용 중이라면 `enableServerPlugins` 설정은 그대로 두세요.

[실리태번 공식 확장 안내](https://docs.sillytavern.app/extensions/) · [서버 플러그인 안내](https://docs.sillytavern.app/for-contributors/server-plugins/) · [안드로이드 설치 환경](https://docs.sillytavern.app/installation/android-%28termux%29/) · [macOS와 Linux 설치 환경](https://docs.sillytavern.app/installation/linuxmacos/)
