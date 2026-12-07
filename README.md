# 의회자막·예상질의 대시보드 통합

`dist/CouncilMeetingSuite.exe`를 실행하면 한 PC에서 자막 모니터링과 대시보드 서버가 함께 시작합니다.
트레이에서 모니터링과 대시보드를 열거나 두 서버를 종료할 수 있습니다.
모니터링의 회의 서버 주소는 자동으로 입력됩니다. 트레이의 **대시보드 관리자 키 확인**에서 최초 생성된 키를 확인합니다.
참석자는 서버 PC의 내부망 IP와 대시보드 포트(기본 8888)로 접속합니다.
포트가 사용 중이면 실행 중인 서버를 확인하거나 `--dashboard-port`로 다른 포트를 지정합니다.

통합본의 자료와 관리자 키는 `%LOCALAPPDATA%/CouncilMeetingSuite`에 저장합니다.
기존 설치 데이터가 필요하면 두 서버를 종료한 상태에서 기존 대시보드의 `server-data`를 통합본의 `dashboard-data`로 복사합니다.
자막 자료 이전은 기존 `CouncilCaptions` AppData의 `data`와 `asset` 폴더를 함께 복사합니다.

## 빌드

1. `npm ci`로 PDF.js를 준비합니다.
2. 예상질의대시보드의 `npm run build:windows`로 생성한 ZIP에서 `runtime`, `scripts`, `netlify`, `netlify-deploy`를 이 프로젝트의 `dashboard` 아래에 풉니다.
3. Python 환경에 `requirements-nlp.txt`, PyInstaller, pystray, Pillow를 설치한 뒤 `python build-exe.py`를 실행합니다.

배포 시 `build-exe.py`의 `EXE_VERSION`을 올립니다. ## 외부 참석자용 Cloudflare Tunnel

1. Cloudflare에서 원격 관리형 터널을 만들고 공개 HTTPS 호스트명의 서비스 주소를 `http://127.0.0.1:8889`로 지정합니다. 참석자 제한이 필요하면 해당 호스트명에 Cloudflare Access 정책을 설정합니다.
2. 서버 PC의 `%LOCALAPPDATA%/CouncilMeetingSuite`에 `tunnel-url.txt`와 `tunnel-token.txt`를 만들고 각각 공개 HTTPS 주소와 터널 토큰을 한 줄로 저장합니다. 토큰 파일은 공유하지 않습니다.
3. Cloudflare의 Windows용 `cloudflared.exe` 2025.4.0 이상을 같은 폴더에 두거나 PATH에 설치합니다. 통합 EXE를 재시작하고 트레이의 **외부 대시보드 열기**로 확인합니다. 터널 연결 로그는 같은 폴더의 `tunnel.log`입니다.

터널용 중계 포트는 로컬호스트에서만 열립니다. 포트를 바꾸려면 `--tunnel-relay-port`와 Cloudflare 서비스 주소를 같이 변경합니다. 운영자는 기존 로컬 주소에서 모니터링을 사용합니다.


## 통합 서버 설정 페이지

모니터링에서 **설정**을 누르거나 트레이에서 **설정 열기**를 선택합니다. 관리자 키, 공개 주소, 터널 토큰을 저장한 뒤 통합 EXE를 다시 실행하면 적용됩니다. 현재 설치형 구성에서 Cloudflare 계정 API 키나 Ably 키는 필요하지 않습니다. 첫 터널 등록 시 `cloudflared.exe`는 별도로 설치합니다.

## 시스템 모식도

```mermaid
flowchart LR
    Council["충북도의회 생방송"] --> Monitor
    Operator["운영자 브라우저"] --> Monitor
    subgraph PC["서버 PC · CouncilMeetingSuite.exe"]
        Monitor["자막 모니터링 · 8766"]
        Settings["로컬 설정 페이지"]
        Dashboard["예상질의 대시보드 · 8888"]
        Relay["터널 중계 · 127.0.0.1:8889"]
        Client["cloudflared"]
        Store[("AppData · 회의, PDF, SQLite, 설정")]
        Monitor --> Settings
        Settings --> Store
        Monitor -->|"회의 제어·PDF 페이지 전송"| Dashboard
        Monitor --> Store
        Dashboard --> Store
        Client --> Relay --> Dashboard
    end
    Visitor["외부 참석자 브라우저"] -->|"공개 HTTPS 주소"| Edge["Cloudflare"]
    Edge <-->|"터널"| Client
    LAN["내부망 참석자 브라우저"] --> Dashboard
```

대시보드는 같은 접속 경로로 PDF를 제공하고 SSE로 답변 쪽 이동과 설명자료 팝업 이벤트를 전송합니다. 설정 페이지는 서버 PC에서만 엽니다.
