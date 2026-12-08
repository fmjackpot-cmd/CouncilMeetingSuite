# Cloudflare Pages로 통합 대시보드 전환

Cloudflare Pages는 참가자용 **열린 회의** 화면과 회의 목록·접속 확인·터널 발급을 제공합니다. D1에는 회의 이름, ID, 접속 상태와 마지막 공유 페이지가 들어갑니다. PDF와 실시간 페이지 제어는 운영자 PC에서 기존 터널로 제공합니다.

## 1. D1 데이터베이스 준비

1. Cloudflare에서 **Storage & databases → D1 SQL Database → Create database**를 열고 이름을 `suite-meetings`로 정합니다.
2. 만든 `suite-meetings`의 **Console** 탭을 엽니다. 이 저장소의 [schema.sql](schema.sql) 내용 전체를 붙여넣고 **Execute**를 누릅니다. **Tables**에서 `suite_rooms`와 `suite_rate_limits`가 보이면 완료입니다.

Cloudflare 콘솔에서 이 단계까지 끝낼 수 있습니다. 터미널 사용을 선호하면 아래 Wrangler 명령도 같은 Cloudflare D1 데이터베이스에 적용됩니다.

   ```powershell
   npx wrangler login
   npx wrangler d1 execute suite-meetings --remote --file cloudflare-pages/schema.sql
   ```

## 2. Pages 프로젝트와 환경 설정

**Workers & Pages → Create application → Pages → Connect to Git**에서 `CouncilMeetingSuite` 저장소를 연결합니다.

| Pages 빌드 항목 | 값 |
|---|---|
| 프로젝트 이름 | 예시 `council-meetings` |
| Production branch | `codex/cloudflare-pages` |
| Framework preset | None |
| Root directory | `cloudflare-pages` |
| Build command | `node build.mjs` |
| Build output directory | `public` |

첫 배포 후 **Settings → Bindings**에서 D1을 추가합니다. 변수 이름은 **`SUITE_DB`**, 데이터베이스는 **`suite-meetings`**입니다. **Settings → Functions → Compatibility flags**에서 **`nodejs_compat`**를 추가합니다. 호환 날짜가 표시되면 `2026-12-08` 또는 그 이후 날짜를 사용합니다.

**Settings → Variables and Secrets**의 Production에 아래 값을 추가합니다.

| 이름 | 값 |
|---|---|
| `SUITE_TUNNEL_DOMAIN` | `enylyn.stream` |
| `SUITE_REGISTRATION_KEY` | 현재 운영자 PC 설정에 저장한 그룹 등록 키. Secret으로 저장 |
| `CF_ACCOUNT_ID` | Cloudflare Account ID |
| `CF_ZONE_ID` | `enylyn.stream`의 Cloudflare Zone ID |
| `CF_TUNNEL_API_TOKEN` | 대상 계정의 Cloudflare Tunnel Edit와 대상 도메인의 DNS Edit 권한이 있는 토큰. Secret으로 저장 |

바인딩·호환 플래그·변수를 저장한 뒤 Production을 재배포합니다. Pages 임시 주소 끝에 `/.netlify/functions/room-directory`를 붙여 열면, 새 저장소에서는 `{"rooms":[]}`가 표시됩니다. 이 경로는 기존 EXE와의 호환을 위해 그대로 사용합니다.

## 3. 임시 주소에서 확인하고 공통 도메인 전환

1. 테스트용 운영자 PC에서 **공통 회의 주소**를 Pages의 `https://프로젝트명.pages.dev`로 설정하고, 같은 등록 키를 저장한 뒤 EXE를 다시 실행합니다. 기존에 발급받은 터널 주소가 있다면 그대로 사용할 수 있습니다.
2. 테스트 회의를 하나 개설합니다. 휴대전화에서 Pages 주소로 들어가 목록, 참여 접속코드, PDF 열기, 페이지 전송을 확인합니다. 테스트를 끝내면 회의를 명시적으로 종료합니다.
3. 운영 중인 Netlify 회의가 모두 끝난 뒤 Cloudflare Pages의 **Custom domains**에서 **`meet.enylyn.stream`**을 추가합니다. 기존 Netlify CNAME과 충돌하면 Cloudflare DNS에서 `meet` 레코드만 Pages 안내에 맞게 전환합니다.
4. 운영자 PC의 **공통 회의 주소**를 `https://meet.enylyn.stream`으로 돌려놓고 서버 프로그램을 재시작합니다. Netlify Blobs에 있던 열린 회의 ID와 상태는 D1에 자동으로 복제되지 않습니다.

## 4. EXE 변경 때 웹 빌드 건너뛰기

Pages 프로젝트의 **Settings → Build → Build watch paths**에서 아래 경로만 포함합니다.

```text
cloudflare-pages/*
dashboard/netlify-deploy/meetings.*
dashboard/netlify-deploy/_headers
dashboard/netlify/lib/room-directory.mjs
dashboard/netlify/lib/provision-tunnel.mjs
```

이 구성을 적용하면 `dist/`의 EXE만 바뀐 푸시는 Pages 빌드를 일으키지 않습니다.