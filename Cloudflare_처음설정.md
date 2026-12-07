# 외부 참석자 접속 설정

**처음 한 번만** 아래 순서대로 설정합니다. 예시에서 `example.com`은 설명용입니다. 화면에서는 본인이 관리하는 도메인을 선택하세요.

## 1. Cloudflare에 도메인이 있는지 확인

1. [Cloudflare 대시보드](https://dash.cloudflare.com/)에 로그인합니다.
2. 도메인 목록에 사용할 도메인이 있고 상태가 **Active**인지 확인합니다.
3. 목록에 없다면 **Add a domain**으로 보유 도메인을 추가합니다. Cloudflare가 네임서버 변경을 안내하면 도메인을 구입한 사이트에서 변경하고 **Active**가 될 때까지 기다립니다. 사용할 도메인이 없다면 먼저 도메인을 준비해야 합니다.

[도메인 추가 안내](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/)

## 2. 터널을 만들고 토큰 복사

1. Cloudflare 왼쪽 메뉴에서 **Networking → Tunnels**를 엽니다. **Zero Trust** 화면을 쓰는 경우 **Networks → Connectors**에서 터널을 찾을 수 있습니다.
2. **Create Tunnel**을 누릅니다. 유형을 묻는 화면이 있으면 **Cloudflared**를 선택합니다.
3. 이름에 `council-dashboard`를 입력하고 생성합니다.
4. **Windows**를 선택합니다. 설치 명령에 길게 표시되는 **터널 토큰 값만** 복사합니다. 토큰은 잠시 보관했다가 4단계에서 입력합니다.
5. 통합본이 터널을 시작하므로 화면에 나온 서비스 설치 명령은 실행하지 않고 다음 단계로 넘어갑니다. 이 시점에는 터널이 아직 연결되지 않았을 수 있습니다.

[Cloudflare 터널 만들기](https://developers.cloudflare.com/tunnel/get-started/)

## 3. 참석자용 주소 만들기

![Cloudflare 대시보드의 실제 Published application 설정 화면](guide-images/cloudflare-published-route.webp)

*Cloudflare 공식 문서의 예시 화면입니다. 화면 속 예시 값은 아래 표의 값으로 바꿔 입력하세요.* [화면 출처](https://docs-preview1-796d3420.pages.dev/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)

1. 만든 터널을 열고 **Routes → Add route → Published application**을 누릅니다.
2. 다음과 같이 입력합니다.

| 화면 항목 | 입력할 값 |
|---|---|
| Subdomain | `meeting` |
| Domain | 1단계에서 확인한 본인 도메인 |
| Path | 비워 둡니다 |
| Type | `HTTP` |
| Service URL | `127.0.0.1:8889` |

Type을 고르는 칸 없이 URL만 입력하는 화면이라면 `http://127.0.0.1:8889` 전체를 입력합니다.

3. **Save**를 누릅니다. 도메인이 `example.com`이라면 참석자용 주소는 `https://meeting.example.com`입니다. 본인 화면에 나온 HTTPS 주소를 복사합니다.

[공개 주소 연결 안내](https://developers.cloudflare.com/tunnel/get-started/#publish-an-application)

## 4. 서버 PC에서 통합본에 입력

![통합본의 실제 설정 화면. 외부 대시보드 주소와 Cloudflare Tunnel 토큰 입력칸이 보입니다.](guide-images/suite-settings.png)

*통합본 설정 화면입니다. 외부 대시보드 주소 칸에는 Cloudflare의 Published application에서 만든 공개 HTTPS 주소를 입력하세요. 화면의 예시는 https://meeting.example.com입니다.*

1. `CouncilMeetingSuite.exe`를 열고 모니터링에서 **설정**을 누릅니다.
2. **외부 대시보드 주소**에 3단계에서 Cloudflare에 만든 공개 호스트명의 HTTPS 주소를 붙여넣습니다. 예를 들어 Cloudflare에서 `meeting.example.com`을 만들었다면 `https://meeting.example.com`을 입력합니다.
3. **Cloudflare Tunnel 토큰**에 2단계에서 복사한 값만 붙여넣습니다. 이미 등록한 토큰은 별표로 표시됩니다. 그대로 사용할 때는 토큰 칸을 건드리지 않으면 됩니다.
4. **대시보드 관리자 키**는 처음에는 비워 두세요. 자동 생성된 키가 유지됩니다.
5. **저장**을 누르고 트레이에서 통합본을 종료한 뒤 다시 실행합니다.
6. 공식 다운로드 페이지가 자동으로 열리면 **Windows 64비트 MSI**를 설치합니다. 통합본을 다시 시작하고 설정 화면에 **설치 감지됨**이 표시되는지 확인합니다.

[cloudflared Windows 다운로드](https://developers.cloudflare.com/tunnel/downloads/#windows)

## 5. 외부 접속 확인 후 링크 전달

![Cloudflare 대시보드에서 연결된 Connector를 표시하는 실제 화면](guide-images/cloudflare-connector.webp)

*Cloudflare 공식 문서의 연결 예시입니다. 통합본을 다시 실행하면 이 화면의 Connectors 목록에서 연결을 확인할 수 있습니다.* [화면 출처](https://docs-preview1-796d3420.pages.dev/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)

1. Cloudflare의 터널 목록에서 만든 터널이 **Healthy**인지 확인합니다.
2. 모니터링에서 회의를 하나 엽니다.
3. 휴대전화의 Wi-Fi를 끄고 모바일 데이터로 참석자 HTTPS 주소를 엽니다. 대시보드가 열리고 회의가 목록에 보이는지 확인합니다.
4. 확인한 **HTTPS 주소만** 참석자에게 보냅니다. 터널 토큰과 대시보드 관리자 키는 운영자만 보관합니다.

**주소가 열리지 않을 때**는 통합본이 실행 중인지 확인하세요. 터널이 연결되지 않으면 설정의 토큰과 `%LOCALAPPDATA%/CouncilMeetingSuite/tunnel.log`를 확인합니다. 터널이 Healthy인데 **502**가 나오면 Cloudflare의 Service URL이 `http://127.0.0.1:8889`인지 다시 확인합니다.

참석자를 지정된 사람으로 제한하려면 링크를 보내기 전에 공개 호스트명에 Cloudflare Access 로그인 정책을 설정하세요. [Cloudflare Access 설정](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)
