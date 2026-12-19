# 외부 데이터 갱신 스케줄러

## 시장별 확정 종가

기존 5분 주기 Worker는 [현지 수집 시간](src/close-times.json)이 되면 `refresh-confirmed-daily-closes.yml`에 `market=auto`를 전달합니다. 사이트 빌드가 진행 중이어도 요청하며, 한국과 일본처럼 수집 시각이 같은 시장은 한 번에 요청합니다. GitHub 예약 작업이 10분 뒤 예비 실행을 요청합니다. 실제 실행 시각은 대기열에 따라 늦어질 수 있습니다.

수집기는 시장별로 거래일과 당일 종가를 확인합니다. 조회 가능한 이력 중 당일 종가가 80% 이상이면 `data/stock-daily-closes/last-success.json`에 해당 시장의 현지 거래일을 기록하고 다음 자동 실행에서는 건너뜁니다. 제공처의 반영이 늦은 시장은 확인된 종가를 보관하고 다음 자동 실행에서 재시도합니다. 수동으로 시장을 지정하면 완료 기록과 관계없이 수집할 수 있습니다.

## 사이트 빌드

Cloudflare Worker가 PC와 관계없이 5분마다 `juyeop-dev/find_peer_stock`의 `main` 브랜치에 있는 `build-site.yml`을 실행합니다. Worker는 실행 요청과 오래 멈춘 대기열 복구를 담당하며 실제 시세 수집·정적 데이터 생성·GitHub Pages 배포는 기존 Actions가 담당합니다. 저장소의 GitHub cron은 예비 경로로 유지합니다.

`queued`, `in_progress`, `waiting`, `pending`, `requested` 실행이 있으면 이번 요청을 건너뜁니다. 상태별 조회라 오래된 진행 중 실행이 최근 완료 실행에 가려지지 않습니다. 조회 실패 시에도 실행 요청을 보내지 않습니다. 이 조회는 원자적 잠금이 아니므로 동시에 발생하는 GitHub cron까지 완전히 중복 방지하지는 못하며 기존 워크플로의 `concurrency` 설정이 배포 겹침을 제어합니다. [GitHub 실행 조회 API](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow)

생성 시각과 마지막 변경 시각이 모두 45분 이상 지난 `queued`·`pending` 실행은 상태별 최대 100건 중 가장 오래된 한 건을 골라 ID·워크플로·브랜치·상태·시각을 개별 조회로 재검증합니다. 일반 취소가 409이면 다시 검증한 뒤 강제 취소를 한 번 요청합니다. 취소가 수락되면 다음 예약 실행에서 재확인합니다. 실행 중인 빌드나 승인 대기는 취소하지 않습니다.

두 취소 API가 모두 409를 반환하면 대상의 실제 작업이 0개인지 확인하고, 모든 실행 상태를 다시 조회합니다. 동일한 오래된 대기 실행 외에 다른 실행이 없을 때만 새 빌드를 요청합니다. 작업이 있거나 조회 실패·누락·상태 변경이 있으면 건너뜁니다. 2026-09-14에는 27시간 이상 멈춘 작업 0개의 대기 실행이 두 취소 요청을 모두 거부하는 현상을 실제 확인했습니다. 정상 요청은 API 6회, 취소 복구는 최대 9회, 빈 대기 실행을 건너뛰는 경우는 최대 16회입니다. 조회와 요청 사이의 경합은 GitHub 워크플로의 `concurrency` 설정으로 제어합니다.

2026-09-12 운영 점검에서 Workers 런타임이 `fetch(..., { redirect: "error" })`를 거부해 GitHub 요청 전 `list_runs_network_error`가 발생하는 문제를 재현하고 수정했습니다. `redirect: "manual"`로 요청하며 3xx 응답은 오류로 처리합니다. 다른 주소로 인증정보를 전달하지 않습니다. Node의 모의 응답 테스트 외에 실제 workerd와 Cloudflare 원격 프리뷰에서 요청 성공을 확인했습니다.

## 비용 없이 운영하는 조건

**Cloudflare Workers Free 플랜만 사용합니다.** 이 작업을 위해 유료 플랜에 가입하거나 결제정보를 추가할 필요는 없습니다. 로그인한 계정의 Workers 플랜이 Free인지 확인한 뒤 배포합니다.

- 5분 예약 실행은 하루 288회입니다. Workers Free의 하루 100,000회와 실행당 CPU 10ms 범위에서 동작하는 작은 HTTP 호출 스케줄러이며, 실제 수집과 빌드는 GitHub에서 수행합니다. 네트워크 응답 대기는 CPU 사용 시간에 포함되지 않습니다. 계정의 다른 Worker와 일일 한도를 공유합니다. [공식 요금](https://developers.cloudflare.com/workers/platform/pricing/)
- 무료 한도를 넘으면 실행이 제한됩니다. 무료 플랜 사용량 초과를 이유로 유료 플랜으로 자동 전환하는 구성은 아닙니다. [무료 한도](https://developers.cloudflare.com/workers/platform/limits/)
- 데이터베이스, 유료 서버, 사용자 도메인은 사용하지 않습니다. 기본 Worker 로그만 사용합니다.
- 현재 `find_peer_stock`은 공개 저장소이고 워크플로는 표준 `ubuntu-latest` 실행기를 사용하므로 GitHub Actions 실행은 무료입니다. GitHub Pages를 그대로 사용하며 아티팩트는 짧은 기본 보관 기간을 유지합니다. 저장소를 비공개로 바꾸거나 유료 실행기로 바꾸는 경우에는 이 조건을 다시 확인해야 합니다. [GitHub Actions 요금](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

위 내용은 2026-09-12 공식 문서 기준입니다. 무료 플랜의 실행 제한으로 갱신이 실패하면 다음 예약 실행에서 다시 시도하며, 비용을 지불하는 확장으로 전환하지 않습니다.

## 최초 설정

준비물:

- Workers Free 플랜을 사용하는 Cloudflare 계정과 해당 계정의 Worker 배포 권한.
- 가입 이메일 인증을 완료해야 합니다. `10034` 오류는 이메일 인증이 끝나지 않았다는 뜻입니다.
- 새 계정은 Workers 대시보드를 처음 열어 무료 `workers.dev` 계정 주소를 설정해야 합니다. `10063` 오류는 이 초기 설정이 없다는 뜻입니다. Cron 전용 Worker도 계정 주소가 필요하지만, 이 Worker의 공개 HTTP 접속은 계속 꺼져 있습니다.
- Node.js 22 이상과 npm. Windows 명령은 PowerShell의 npm 스크립트 실행 정책에 영향을 받지 않도록 `npx.cmd`를 사용합니다. macOS/Linux에서는 `npx`를 사용합니다. [Wrangler 설치 안내](https://developers.cloudflare.com/workers/wrangler/install-and-update/)
- GitHub 저장소에서 Actions와 Pages가 활성화되어 있고 `main`에 `workflow_dispatch`가 포함된 `build-site.yml`이 있어야 합니다.
- GitHub **fine-grained personal access token**: Resource owner `juyeop-dev`, Repository access는 **Only select repositories → find_peer_stock**, Repository permissions는 **Actions: Read and write**만 추가합니다. 자동 포함되는 Metadata 읽기를 제외한 Contents·Workflows 등의 추가 권한은 필요 없습니다. 만료일을 기록하고 만료 전에 교체합니다. [GitHub workflow dispatch 권한](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)

저장소 루트 `stock_peer_site`에서 실행합니다.

```powershell
Set-Location automation/refresh-scheduler
node --test
npx.cmd wrangler@4.131.1 login --scopes account:read user:read workers_scripts:write workers_tail:read
npx.cmd wrangler@4.131.1 deploy --dry-run
npx.cmd wrangler@4.131.1 deploy
npx.cmd wrangler@4.131.1 secret put GITHUB_TOKEN
```

마지막 명령의 비공개 입력창에 GitHub 토큰을 입력합니다. 토큰을 채팅, 명령 인자, `wrangler.jsonc`, Git 추적 파일에 붙여 넣지 않습니다. 이 이름은 Worker의 비밀값 이름이며, GitHub Actions가 실행마다 제공하는 임시 `GITHUB_TOKEN`을 복사하는 방식이 아닙니다. `secret put`은 비밀값을 저장한 새 Worker 버전을 즉시 배포합니다. 최초 `deploy`부터 비밀값 등록 전까지 호출되면 `missing_github_token`으로 실패하며 GitHub에는 요청하지 않습니다. [Cloudflare Secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

Windows에서는 준비된 비공개 입력 도구로 마지막 명령을 대신할 수 있습니다.

```powershell
powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File .\register-github-token.ps1
```

[토큰 생성 화면](https://github.com/settings/personal-access-tokens/new?name=Stock%20Peer%20Scheduler&description=Trigger%20find_peer_stock%20refresh%20from%20Cloudflare&target_name=juyeop-dev&expires_in=90&actions=write)은 이름·소유자·90일 만료·Actions 권한을 미리 채웁니다. **Repository access는 직접 `Only select repositories → find_peer_stock`으로 선택**하고 생성합니다. 복사한 토큰을 별도 등록 창에 붙여 넣고 **등록**을 누릅니다. 입력 내용은 가려지고 Wrangler의 표준 입력으로 전달됩니다. 파일에는 토큰을 저장하지 않으며 Git에서 제외되는 `.wrangler/registration-status.json`에는 진행 상태만 남깁니다. 90일은 생성 화면의 기본값이므로 실제 선택한 만료일을 기록해 교체합니다.

계정이 여러 개라면 Wrangler가 제시하는 계정 중 사용할 계정을 선택합니다. 필요하면 `wrangler.jsonc`에 해당 Cloudflare `account_id`를 추가합니다. 설치를 생략하고 `npx`로 Wrangler를 실행하는 구성이며 Worker 자체의 실행 의존성은 없습니다.

## 가동 확인

```powershell
npx.cmd wrangler@4.131.1 tail
```

Cloudflare 대시보드의 Worker 설정에서 Cron Trigger `*/5 * * * *`가 있는지 확인합니다. Cron은 UTC 기준이며 변경 전파에 최대 15분이 걸릴 수 있습니다. [Cloudflare Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

로그의 `dispatched`는 GitHub가 실행 요청을 수락했다는 뜻입니다. [GitHub Actions 실행 목록](https://github.com/juyeop-dev/find_peer_stock/actions/workflows/build-site.yml)에서 `workflow_dispatch` 실행과 Pages 배포 성공을 확인하고 사이트의 데이터 갱신 시각이 바뀌었는지 확인합니다. `skipped`와 `active_workflow`는 앞선 실행이 끝나기를 기다리는 정상 상태입니다. `cancel_requested`·`stale_queue`는 오래된 대기열의 취소 요청이며 완료를 뜻하지 않습니다. `queue_state_changed`와 `queue_cancel_conflict`는 다음 예약 실행에서 다시 확인합니다. 5분은 실행 요청 주기이며 실제 화면 반영에는 GitHub 실행 대기·수집·빌드·배포 시간이 추가됩니다.

오류 코드는 `missing_github_token`, `list_runs_http_401`, `dispatch_http_403`, `list_runs_timeout` 등의 형태입니다. 401은 토큰·만료 여부, 403은 저장소 선택·Actions 권한·API 제한을 확인합니다. 각 API 요청의 제한 시간은 10초입니다. 응답 본문과 원본 예외는 로그에 기록하지 않습니다. 불확실한 dispatch 결과를 같은 호출 안에서 재전송하지 않고 다음 cron에서 실행 상태부터 다시 확인합니다.

Worker는 `scheduled()`만 제공하며 `workers_dev`, `preview_urls`를 끄고 HTTP route를 설정하지 않았습니다. 공개 URL로 실행시키는 수동 엔드포인트는 없습니다. 수동 갱신은 GitHub Actions의 **Run workflow**를 사용합니다. [Wrangler 설정](https://developers.cloudflare.com/workers/wrangler/configuration/)

저장소 루트에서 `python scripts/check_refresh_status.py`를 실행하면 공개 사이트의 생성 시각과 경과 시간을 확인합니다. 20분 넘게 갱신되지 않았거나 응답을 읽지 못하면 종료 코드 `1`을 반환합니다. 배포 명령 성공이나 토큰 등록만으로 운영 검증을 끝내지 말고, 실제 예약 실행에 따른 GitHub 실행과 새 JSON 게시까지 확인합니다.

## 수정·비밀값 교체·중지

코드 또는 설정 변경 후 `node --test`와 `npx.cmd wrangler@4.131.1 deploy`를 실행합니다. 토큰 교체는 `npx.cmd wrangler@4.131.1 secret put GITHUB_TOKEN`을 다시 실행합니다. 중지는 `wrangler.jsonc`의 `triggers.crons`를 `[]`로 바꾼 뒤 배포합니다. GitHub의 예비 cron은 계속 유지됩니다.

이 디렉터리를 저장소에 추가하는 것만으로 Cloudflare가 자동 배포되지는 않습니다. 최초 로그인·Worker 배포·비밀값 등록·위 가동 확인까지 완료해야 외부 스케줄러가 동작합니다.
