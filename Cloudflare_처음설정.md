# Cloudflare 처음 설정 안내서

**의회자막·예상질의 대시보드 통합본 1.5.0의 터널 자동 발급 방식**입니다. 구입 도메인은 `enylyn.stream`으로 가정합니다. `council-demo.netlify.app`은 Netlify에 표시된 실제 사이트 주소로 바꿔 입력하세요.

| 주소 예시 | 용도 | 만드는 곳 |
|---|---|---|
| `https://meet.enylyn.stream` | 참여자가 회의를 찾는 공통 주소 | Netlify에 추가한 뒤 Cloudflare DNS에서 연결 |
| `https://k7m4x.enylyn.stream` | 운영자 PC에서 PDF를 제공하는 주소 | 운영자 PC를 등록할 때 자동 생성 |

**Cloudflare에서 수동으로 만들 레코드는 공통 주소 `meet` 하나입니다.** PC별 터널, PC별 DNS 레코드, 실행용 터널 토큰은 프로그램이 자동으로 준비합니다.

## 1. 구입한 도메인을 Cloudflare에 연결

1. [Cloudflare 대시보드](https://dash.cloudflare.com/)에 로그인하고 사용할 계정을 선택합니다.
2. **Domains → Add a domain**에서 구입한 도메인만 입력합니다. 예시 입력값은 `enylyn.stream`입니다.
3. Cloudflare가 네임서버 두 개를 표시하면 도메인을 구입한 곳의 네임서버 설정에 입력합니다. 이미 Cloudflare에서 관리 중인 도메인은 이 단계가 완료되어 있을 수 있습니다.
4. Cloudflare의 도메인 목록에서 상태가 **Active**인지 확인합니다.

[Cloudflare 도메인 연결 공식 안내](https://developers.cloudflare.com/dns/zone-setups/full-setup/setup/)

## 2. Cloudflare 계정 ID와 영역 ID 복사

1. Cloudflare에서 사용할 도메인을 클릭하고 **Overview**를 엽니다.
2. 아래쪽 **API** 영역에서 **Account ID**와 **Zone ID**를 각각 복사합니다. 둘 다 Netlify에서 사용합니다.
3. Account ID가 보이지 않으면 Cloudflare 대시보드 검색창에서 **Copy account ID**를 검색합니다.

![Cloudflare 공식 화면의 API 영역에 있는 Zone ID와 Account ID](https://developers.cloudflare.com/cdn-cgi/image/onerror=redirect,width=600,height=709,format=webp/_astro/dash-overview-api-highlighted.uHQaRqfT.png)

[Cloudflare 계정 ID와 영역 ID 찾기](https://developers.cloudflare.com/fundamentals/account/find-account-and-zone-ids/)

## 3. Cloudflare API 토큰 만들기

1. 프로필 메뉴에서 **My Profile → API Tokens**를 엽니다. 새 설정 화면에서는 **Settings → User settings → API credentials → API tokens**에 있습니다.
2. **Create token → Start from scratch**를 누릅니다. 화면에 **Create Custom Token**이 있으면 해당 항목을 선택합니다.
3. 이름은 `Council Meeting Suite`로 입력합니다. 권한을 다음과 같이 추가합니다.

| 범위 | 권한 | 대상 |
|---|---|---|
| Account | Cloudflare Tunnel → Edit | 사용할 Cloudflare 계정 |
| Zone | DNS → Edit | 구입한 도메인 `enylyn.stream` |

4. **Continue to summary**에서 두 권한과 적용 대상을 확인하고 **Create token**을 누릅니다.
5. 표시된 토큰 값을 복사합니다. 다음 단계에서 Netlify의 `CF_TUNNEL_API_TOKEN`에 저장합니다. 토큰은 생성 화면에 한 번 표시됩니다.

![Cloudflare 공식 화면의 API 토큰 템플릿 선택](https://developers.cloudflare.com/cdn-cgi/image/onerror=redirect,width=2953,height=1955,format=webp/_astro/template-customize.BZQKf5iV.png)

[Cloudflare API 토큰 생성 화면](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/) · [터널 자동 발급에 필요한 권한](https://developers.cloudflare.com/tunnel/get-started/#create-an-api-token)

## 4. Netlify에 공통 주소 연결

1. Netlify에서 통합 프로젝트 저장소를 가져와 배포합니다. 저장소 루트에 있는 `netlify.toml`이 웹 배포 폴더와 Functions 경로를 지정합니다.
2. 해당 프로젝트의 **Domain management → Add a domain**에서 `meet.enylyn.stream`을 추가합니다. Netlify에 표시된 기본 주소도 확인합니다. 아래의 `council-demo.netlify.app`은 예시입니다.
3. Cloudflare에서 도메인을 선택하고 **DNS → Records → Add record**를 누릅니다.

| Cloudflare 입력 항목 | 값 |
|---|---|
| Type | CNAME |
| Name | `meet` |
| Target | Netlify 기본 주소. 예시 `council-demo.netlify.app` |
| Proxy status | **DNS only** · 회색 구름 |
| TTL | Auto |

4. 저장한 뒤 Netlify에서 도메인 검증과 HTTPS 발급을 확인합니다. `https://meet.enylyn.stream`에 접속했을 때 **열린 회의** 제목이 나오면 주소 연결은 완료입니다. 목록을 정상적으로 가져오려면 다음 단계의 값을 저장하고 재배포합니다.

[Netlify 외부 DNS의 서브도메인 설정](https://docs.netlify.com/manage/domains/configure-domains/configure-external-dns/)

## 5. Netlify에 자동 발급 설정값 입력

Netlify 프로젝트에서 **Project configuration → Environment variables → Add a variable**로 아래 다섯 값을 추가합니다. 범위를 선택할 수 있으면 **Functions**에서 사용할 수 있게 설정하고, 저장한 뒤 프로젝트를 재배포합니다.

| 변수 이름 | 입력할 값 |
|---|---|
| `CF_ACCOUNT_ID` | 2단계의 Account ID |
| `CF_ZONE_ID` | 2단계의 Zone ID |
| `CF_TUNNEL_API_TOKEN` | 3단계의 Cloudflare API 토큰 |
| `SUITE_TUNNEL_DOMAIN` | `enylyn.stream`. 도메인 이름만 입력합니다. |
| `SUITE_REGISTRATION_KEY` | 운영자 PC를 등록할 때 사용할 그룹 키. 암호 관리자 등으로 새 값을 생성하고 보관합니다. |

다시 공통 주소를 열어 **열린 회의가 없습니다**라는 메시지가 나오면 회의 목록 API까지 연결된 상태입니다. Cloudflare API 토큰은 Netlify에서 사용하고, 운영자 PC에는 공통 주소와 그룹 등록 키를 입력합니다.

[Netlify Functions 환경 변수 설정](https://docs.netlify.com/build/functions/environment-variables/)

## 6. 운영자 PC 한 대에서 자동 발급 확인

1. [cloudflared Windows 다운로드](https://developers.cloudflare.com/tunnel/downloads/#windows)에서 Windows 64비트 MSI를 설치합니다. 통합 프로그램이 터널을 시작합니다.
2. Windows 검색에서 **계정의 환경 변수 편집**을 열고, **사용자 변수 → 새로 만들기**로 다음 두 값을 추가합니다.

| 변수 이름 | 입력할 값 |
|---|---|
| `SUITE_DIRECTORY_URL` | `https://meet.enylyn.stream` |
| `SUITE_REGISTRATION_KEY` | 5단계에서 Netlify에 넣은 그룹 등록 키와 같은 값 |

3. 새로 설치하는 PC는 이 상태에서 `CouncilMeetingSuite.exe`를 실행합니다. 기존 수동 터널 주소를 사용하던 PC를 자동 발급으로 전환하는 경우, 설정에서 **외부 대시보드 주소**를 비워 저장한 뒤 트레이에서 프로그램을 완전히 종료하고 다시 시작합니다.
4. 설정 화면에서 PC용 공개 주소가 등록됐는지 확인합니다. 예를 들어 `https://k7m4x.enylyn.stream`과 같이 표시됩니다. 저장된 터널 토큰은 별표로 표시됩니다.
5. Cloudflare의 **Networking → Tunnels**에서 새로 생긴 `suite-`로 시작하는 터널을 찾고 연결 상태를 확인합니다.

![Cloudflare 공식 문서의 연결된 Connector 예시](guide-images/cloudflare-connector.webp)

*공식 문서의 예시 화면입니다. 실제 터널 이름은 PC마다 자동으로 발급됩니다.* [Cloudflare 터널 연결 확인](https://developers.cloudflare.com/tunnel/get-started/)

## 7. 휴대전화로 최종 테스트

1. 모니터링에서 **회의 이름**, **참여 접속코드**, **예상질의 PDF**를 지정하고 회의를 개설합니다. 새 자동 발급 구성에서 쓰는 관리자 키 초깃값은 `000000`입니다. 트레이의 **대시보드 관리자 키 확인**에서 현재 키를 확인할 수 있습니다.
2. 휴대전화의 Wi-Fi를 끄고 모바일 데이터로 `https://meet.enylyn.stream`에 접속합니다.
3. 방을 골라 접속코드를 입력한 뒤 PDF가 열리는지 확인합니다. 모니터링에서 페이지나 설명자료 팝업을 보내 휴대전화에 반영되는지도 확인합니다.
4. 이상이 없으면 두 번째 PC도 6단계를 따라 등록하고 두 PC의 회의를 동시에 열어 봅니다.

참가자에게는 **공통 주소, 회의명 또는 짧은 회의 ID, 참여 접속코드**를 안내합니다.

### 문제 해결

| 화면에 보이는 증상 | 확인할 곳 |
|---|---|
| 공통 주소나 HTTPS가 열리지 않음 | Netlify에 `meet.enylyn.stream`을 추가했는지, Cloudflare의 `meet` CNAME이 올바른 Netlify 주소를 가리키고 **DNS only**인지 확인 |
| 회의 목록을 불러오지 못함 | Netlify Functions가 배포됐는지, 환경 변수를 저장한 뒤 재배포했는지 확인 |
| PC용 주소가 자동 등록되지 않음 | `cloudflared` 설치 감지, Windows 사용자 변수, 기존 수동 주소 유무, Netlify 등록 키와 Cloudflare 토큰 권한 확인 |
| 방이 목록에 안 나옴 | 개설 시 PDF가 등록됐는지, Cloudflare 터널이 연결됐는지, `%LOCALAPPDATA%\CouncilMeetingSuite\tunnel.log` 확인 |
| 목록에 **자료 연결 끊김** 표시 | 운영자 PC와 인터넷 연결 상태 확인. 회의 및 참여 링크는 유지되며, 터널이 복구되면 같은 회의에서 PDF 열람을 재개합니다. |