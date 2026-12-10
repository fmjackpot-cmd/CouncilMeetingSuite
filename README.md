# 의회자막·예상질의 대시보드 통합

`dist/CouncilMeetingSuite-<버전>.exe`를 실행하면 한 PC에서 자막 모니터링과 대시보드 서버가 함께 시작합니다.
1.5.4부터 대시보드용 Node.js 런타임은 EXE에 포함됩니다. Kiwi 분석 엔진도 포함되며, 약 88MB의 한국어 모델은 처음 사용할 때 다운로드해 AppData에 저장합니다.
트레이에서 모니터링과 대시보드를 열거나 두 서버를 종료할 수 있습니다.
이전에 열어 둔 회의는 재시작 후 기존 회의 ID로 다시 연결됩니다. 트레이의 **대시보드 관리자 키 확인**에서 최초 생성된 키를 확인합니다.
자동 발급 구성에서는 참석자가 공통 주소에서 회의를 선택합니다. 웹 대시보드는 해당 회의의 Cloudflare Tunnel로 연결합니다. 모니터링, 대시보드 원본 서버와 터널 중계는 운영자 PC의 루프백에서 수신합니다.
포트가 사용 중이면 실행 중인 서버를 확인하거나 `--dashboard-port`로 다른 포트를 지정합니다.

통합본의 자료와 관리자 키는 `%LOCALAPPDATA%/CouncilMeetingSuite`에 저장합니다.
기존 설치 데이터가 필요하면 두 서버를 종료한 상태에서 기존 대시보드의 `server-data`를 통합본의 `dashboard-data`로 복사합니다.
자막 자료 이전은 기존 `CouncilCaptions` AppData의 `data`와 `asset` 폴더를 함께 복사합니다.

## Cloudflare Pages 배포

공통 주소와 회의 목록을 Pages로 옮기는 절차는 [Cloudflare Pages 전환 안내서](cloudflare-pages/README.md)를 참고하세요.

## 공통 웹 대시보드와 PC별 자동 발급

Netlify에 이 저장소를 연결하고 `meet.enylyn.stream`을 배포 사이트에 연결합니다.
사이트의 Functions 환경변수에 다음 값을 설정합니다.

| 변수 | 값 |
|---|---|
| `SUITE_TUNNEL_DOMAIN` | 구입한 도메인으로 가정한 `enylyn.stream` |
| `SUITE_REGISTRATION_KEY` | 운영자 PC 등록에 쓸 그룹 키 |
| `CF_ACCOUNT_ID` | Cloudflare 계정 ID |
| `CF_ZONE_ID` | 구입한 도메인의 Cloudflare 영역 ID |
| `CF_TUNNEL_API_TOKEN` | 해당 계정의 Tunnel 편집과 해당 영역의 DNS 편집 권한이 있는 API 토큰 |

운영자 PC에서는 통합 프로그램의 **설정**에 그룹 등록 키를 입력합니다. 공통 회의 주소 기본값은 `https://meet.enylyn.stream`입니다.
`cloudflared` 설치 후 프로그램을 열면 PC 전용 터널 설정을 AppData에 저장합니다.
Cloudflare API 토큰은 Netlify에만 둡니다.
새 자동 발급 구성의 관리자 키 초깃값은 `000000`입니다. 관리자 키는 트레이에서 확인하고 설정 화면에서 변경합니다.

모니터링에서 회의 이름, 접속코드와 자료를 선택해 개설합니다. 참여자에게는 공통 주소와 회의 ID, 접속코드를 안내합니다.
PDF는 해당 운영자 PC에서 제공합니다. PC 연결이 끊기면 웹 목록과 마지막으로 기록된 페이지 번호가 남고, PDF 열람은 터널 연결 후 재개됩니다.

## PDF 목차 검사

`목차 검사 실행.bat`을 열고 PDF와 자료 종류를 선택합니다. 기본 검사는 공개 서버의 현행 규칙을 사용하고,
규칙 JSON을 함께 선택하면 같은 PDF의 문항과 본문 범위가 어떻게 달라지는지 비교합니다.
검사할 PDF는 브라우저에서 읽습니다. 규칙 버전과 검토 항목을 확인하고 실제 PDF 쪽 링크로 결과를 점검할 수 있습니다.

공개 규칙을 보완할 때는 `cloudflare-pages/toc-rules/releases`에 새 버전의 JSON을 추가하고
`current.txt`를 해당 버전으로 바꿉니다. 기존 버전 파일은 열린 회의에서 계속 참조합니다.
모니터링에서 회의를 개설할 때 당시 규칙 버전으로 PDF를 색인하고, 대시보드도 같은 버전을 사용합니다.

## 빌드

1. `npm ci`로 PDF.js를 준비합니다.
2. 예상질의대시보드의 `npm run build:windows` ZIP에서 `runtime` 폴더를 이 프로젝트의 `dashboard` 아래에 풉니다.
3. Python 환경에 `requirements-nlp.txt`, PyInstaller, pystray, Pillow를 설치한 뒤 `python build-exe.py`를 실행합니다.

배포 시 `build-exe.py`의 `EXE_VERSION`을 올립니다. 빌드 직전에 이 프로젝트의 `dist`에서 실행 중인 통합판을 종료합니다. 새 EXE가 생성되면 `dist`의 이전 통합판 EXE를 삭제합니다. Conda 기반 환경에서는 빌드에 필요한 DLL 검색 경로를 자동으로 추가합니다.

## 수동 Cloudflare Tunnel 설정

1. Cloudflare에서 원격 관리형 터널을 만들고 공개 HTTPS 호스트명의 서비스 주소를 `http://127.0.0.1:8889`로 지정합니다. 참석자 제한이 필요하면 해당 호스트명에 Cloudflare Access 정책을 설정합니다.
2. 서버 PC의 `%LOCALAPPDATA%/CouncilMeetingSuite`에 `tunnel-url.txt`와 `tunnel-token.txt`를 만들고 각각 공개 HTTPS 주소와 터널 토큰을 한 줄로 저장합니다. 토큰 파일은 공유하지 않습니다.
3. Cloudflare의 Windows용 `cloudflared.exe` 2025.4.0 이상을 같은 폴더에 두거나 PATH에 설치합니다. 통합 EXE를 재시작하고 트레이의 **외부 대시보드 열기**로 확인합니다. 터널 연결 로그는 같은 폴더의 `tunnel.log`입니다.

터널용 중계 포트는 로컬호스트에서만 열립니다. 포트를 바꾸려면 `--tunnel-relay-port`와 Cloudflare 서비스 주소를 같이 변경합니다. 운영자는 기존 로컬 주소에서 모니터링을 사용합니다.


## 통합 서버 설정 페이지

모니터링에서 **설정**을 누르거나 트레이에서 **설정 열기**를 선택합니다. 관리자 키, 공개 주소, 터널 토큰을 저장한 뒤 통합 EXE를 다시 실행하면 적용됩니다. 현재 설치형 구성에서 Cloudflare 계정 API 키나 Ably 키는 필요하지 않습니다. 설정 화면에 `cloudflared` 설치 감지 결과와 공식 Windows 다운로드 링크가 표시됩니다. 통합본 AppData, PATH, Windows의 일반 설치 경로를 확인합니다. 외부 주소를 저장했는데 설치를 감지하지 못하면 다음 일반 실행에서 다운로드 페이지가 자동으로 열립니다.

## 시스템 모식도와 데이터 접근

```mermaid
flowchart LR
    Feed["충북도의회 생방송"] -->|"자막 수집"| Monitor
    Operator["운영자 · 서버 PC 브라우저"] -->|"로컬 HTTP"| Monitor
    Operator -->|"로컬 HTTP"| Dashboard
    Visitor["참석자 브라우저"] -->|"공개 HTTPS"| Edge["Cloudflare"]
    Edge <-->|"터널"| Relay
    subgraph PC["서버 PC · 모든 수신 포트는 루프백"]
        Monitor["모니터링 · 127.0.0.1:8766"]
        Settings["로컬 설정 · /settings"]
        Relay["cloudflared → 중계 · 127.0.0.1:8889"]
        Dashboard["대시보드 · 127.0.0.1:8888"]
        Captions[("자막 SQLite")]
        Materials[("자료 PDF와 검색 색인 SQLite")]
        Meetings[("회의 상태·첨부파일·공유 PDF")]
        Credentials[("AppData · 관리자 키·터널 토큰")]
        Monitor -->|"저장·자막 조회"| Captions
        Monitor -->|"PDF 열기·색인 검색"| Materials
        Monitor -->|"관리자 키 인증·파일 등록·쪽 전송"| Dashboard
        Relay <-->|"회의 조회·PDF 응답·SSE"| Dashboard
        Dashboard -->|"회의 저장·공유 PDF 읽기"| Meetings
        Monitor --> Settings
        Settings -->|"설정 저장"| Credentials
        Credentials -->|"관리자 요청 검증"| Dashboard
        Credentials -->|"터널 연결 인증"| Relay
    end
```

| 데이터 | 작성·저장 경로 | 읽는 경로 |
|---|---|---|
| 생방송 자막 | 모니터링이 방송에서 수집해 `data/captions.sqlite3`에 저장 | 서버 PC 모니터링 화면과 자막 CSV |
| 설명자료·답변서 원본과 검색 색인 | 모니터링이 `asset` 및 `data/materials.sqlite3`에 저장 | 서버 PC 모니터링의 자료 검색·PDF API |
| 회의 상태·공유 PDF·첨부파일 | 관리자 요청 또는 모니터링의 등록·전송 요청을 대시보드가 처리해 `dashboard-data`에 저장 | 참석자는 공개 HTTPS의 회의·문서 API로 조회. 쪽 전송과 팝업 이벤트는 SSE로 수신 |
| 관리자 키·터널 토큰·공개 주소 | 서버 PC의 설정 페이지가 AppData에 저장 | 대시보드는 관리자 요청 인증에 키를 사용하고 cloudflared는 터널 연결에 토큰을 사용. 공개 주소는 참석자 링크에 사용 |

파일 경로는 `%LOCALAPPDATA%/CouncilMeetingSuite` 기준입니다. 참석자는 대시보드가 회의에 공유한 자료에 접근합니다. 참석 범위를 제한하려면 Cloudflare에서 공개 호스트명에 Access 정책을 설정합니다.
"# CouncilMeetingSuite" 
