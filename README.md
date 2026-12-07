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
