# 생산관리 재고분석 앱 (stock-report)

현장에서 스마트폰으로 입고·출고·재고·특이사항을 한 줄씩 입력하면, 품목별로 집계해 일일보고를 메일로 보내는 앱이다. Expo(React Native)로 만든다.

모든 결정은 아래 세 원칙을 따른다. 원칙끼리 부딪히면 **쉬운 사용 > 최소 비용 > 기능 추가** 순으로 우선한다.

1. **누구나 쉽게** — 스마트폰이 익숙하지 않은 현장 작업자도 설명 없이 쓸 수 있어야 한다.
2. **최소 비용** — 무료로 운영할 수 있는 구성을 기본으로 한다. 돈이 드는 것은 사용자 승인 없이 추가하지 않는다.
3. **피드백을 받아 쉽게 수정** — 사용자 의견을 작은 변경으로 빨리 반영하고, 반영 중에 기존 데이터를 잃지 않는다.

## 명령어

```bash
npm test                 # 로직 테스트 (node:test, tests/*.test.mjs)
npx expo start           # 개발 서버. 폰의 Expo Go로 QR 스캔 (PC와 같은 Wi-Fi)
npx expo start --android # 연결된 에뮬레이터/폰에서 바로 열기
npx expo install <pkg>   # 의존성 추가는 항상 이것으로 (SDK 버전에 맞는 버전을 고름)
```

### APK 빌드 (로컬, 무료)

`android/`는 `npx expo prebuild --platform android`로 생성되는 폴더이고 git에서 제외된다. `app.json`을 바꾸면 다시 생성한다. 빌드 명령은 PowerShell 기준이다.

```powershell
$env:JAVA_HOME="C:\Program Files\Android\Android Studio\jbr"; $env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
cd android; .\gradlew.bat assembleRelease --no-daemon "-PreactNativeArchitectures=arm64-v8a,x86_64"
# 결과: android\app\build\outputs\apk\release\app-release.apk (이 PC에서 약 17분)
```

- `arm64-v8a`는 실제 폰용, `x86_64`는 에뮬레이터용이다.
- 패키지 ID는 `com.stockreport.app`이다. 새 버전을 배포할 때마다 `app.json`의 `version`과 `android.versionCode`를 올린다.
- **배포는 GitHub Releases**(공개 저장소 `shain1912/stock-report`)로 한다. APK 파일 이름은 항상 `stock-report.apk`로 올린다. 그래야 사용자에게 준 고정 주소 `https://github.com/shain1912/stock-report/releases/latest/download/stock-report.apk`가 계속 최신 버전을 가리킨다.
  `gh release create vX.Y.Z <폴더>\stock-report.apk --title "재고보고 vX.Y.Z" --notes-file <노트>`
  릴리스 노트에는 설치 경고를 무시하고 설치하라는 안내와 바뀐 점을 현장 용어로 쓴다.
- 지금은 템플릿 기본값인 debug 키로 서명된다. 직접 설치(사이드로드)용으로만 쓴다. Play 스토어에 올리려면 업로드 키를 만들어 서명해야 하고, 키 파일은 git에 넣지 않는다.

## 구조

- `App.js` — 화면(UI)과 상태, 기기 저장, 동기화 시점 관리, 메일 발송
- `src/logic.js` — **순수 함수만**: 입력 파싱(`parseEntry`), 집계(`buildReport`), 클라우드 병합(`mergeRemote`), 보고서 문구(`reportText`/`reportHtml`). React·기기 API를 import하지 않는다.
- `src/cloud.js` — Supabase RPC 호출(fetch만 사용, SDK 없음)과 동기화 코드 생성
- `tests/logic.test.mjs` — `src/logic.js` 테스트

입력 해석이나 집계 규칙을 바꾸는 피드백은 대부분 `src/logic.js`만 고치면 된다. 이 분리를 유지해야 한다. 화면 코드에 계산 로직을 넣지 말고, 새 규칙은 logic.js에 함수로 추가한 뒤 테스트를 붙인다.

## 1. 누구나 쉽게 쓰는 화면

- **한 줄 입력이 기본**: `입고 사과 10박스 #거래처A`처럼 말하듯이 쓰면 되게 한다. 입력 칸이나 단계를 늘리기보다 파서가 알아듣게 고친다.
- 입력하는 동안 해석 결과(`→ [입고] 사과 10박스`)를 미리 보여 주는 것을 유지한다. 사용자가 저장 전에 틀린 걸 알아챌 수 있어야 한다.
- 화면의 모든 문구는 **현장 한국어**로 쓴다(입고/출고/재고/메모). "엔트리", "싱크" 같은 개발 용어는 쓰지 않는다.
- 터치 영역은 최소 48dp, 본문 글자는 16 이상. 장갑을 낀 손이나 노안을 고려한다.
- 핵심 동작(기록 추가, 보고 보내기)은 앱을 연 화면에서 3번 이내 탭으로 끝나야 한다. 설정 화면, 로그인, 튜토리얼을 앞에 끼워 넣지 않는다.
- 되돌리기 어려운 동작(삭제)만 확인창을 띄운다. 그 밖의 동작에는 확인창을 늘리지 않는다.
- 오류 메시지는 "무엇이 안 됐고 어떻게 하면 되는지"를 한국어 한 문장으로 쓴다.
- 인터넷이 안 되는 창고에서도 기록은 되어야 한다(**오프라인 우선**). 네트워크가 필요한 기능은 실패해도 입력한 데이터를 잃으면 안 된다.

## 2. 최소 비용 설계

- 데이터는 **기기에 먼저 저장**(AsyncStorage)하고, Supabase 무료 플랜에 백업·공유한다(아래 "클라우드 저장"). 메일은 기기의 메일 앱(`expo-mail-composer`)으로 보낸다. 메일 앱이 없으면 공유 화면으로 대체한다.
- **Expo Go에서 돌아가는 상태를 유지한다.** Expo Go에 없는 네이티브 모듈을 추가하면 개발 빌드가 필요해져 테스트 비용이 늘어난다. 꼭 필요하면 먼저 사용자에게 이유를 설명하고 묻는다.
- 서버가 정말 필요해질 때(여러 사람 공유, 매일 자동 발송 등)는 **무료 등급**부터 쓴다. 우선 후보는 Supabase(DB + 예약 작업)와 무료 메일 API다. 도입 전에 예상 비용과 무료 한도를 사용자에게 알린다.
- 앱 배포는 EAS Build/Update 무료 등급을 쓴다. 스토어 등록비 같은 유료 항목은 사용자가 결정한다.
- API 키나 비밀값을 앱 코드에 넣지 않는다. 앱은 누구나 뜯어볼 수 있으므로, 키가 필요한 기능은 서버(예: Supabase Edge Function)를 거치게 한다.
- 의존성은 꼭 필요할 때만 추가한다. 몇 줄로 짤 수 있는 기능(날짜 포맷, 합계 등)에 라이브러리를 쓰지 않는다.

## 클라우드 저장 (Supabase)

- 프로젝트: `pokemon-goods-shop` (ref `pzudtqscufvvjkivxlwu`, 서울, **무료 플랜**). 다른 앱과 같이 쓰는 프로젝트라서 이 앱의 DB 객체는 모두 `stock_` 접두어를 붙인다. 다른 앱의 테이블(`products`, `orders`, `ft_*` 등)은 건드리지 않는다.
- 로그인은 없다. 설치할 때마다 무작위 **동기화 코드**(`xxxx-xxxx-xxxx`)가 생긴다. 같은 코드를 넣은 폰끼리 기록을 공유하고, 새 폰에서는 이 코드로 기록을 복원한다.
- `public.stock_entries`는 RLS를 켜고 정책을 두지 않았으며, anon과 authenticated 권한도 회수했다. 그래서 테이블을 직접 읽거나 쓸 수 없고, 아래 두 RPC로만 접근한다. Supabase advisor가 이 두 함수에 대해 "anon이 SECURITY DEFINER 함수를 실행할 수 있다"고 경고하는데, 로그인 없는 구조라서 일부러 열어 둔 것이다.
  - `stock_sync(p_code, p_entries, p_deleted)`: 업로드(같은 id는 무시)와 삭제 처리. 삭제는 `deleted_at`을 채우는 방식이고, 한 번에 500건까지 받는다.
  - `stock_list(p_code)`: 해당 코드의 살아 있는 기록 전체를 돌려준다.
- 앱 동기화 방식:
  - 시작할 때, 앱이 다시 앞으로 나올 때, 코드를 바꿀 때 서버 목록을 받아온다.
  - 기록을 추가하거나 지우면 1.5초 뒤 업로드하고, 올릴 것이 남아 있으면 30초마다 다시 시도한다.
  - 병합 규칙은 `mergeRemote`에 있고 테스트가 있다.
- 기록의 `synced` 필드가 없거나 false면 아직 안 올라간 기록이다. 지운 기록의 id는 `pendingDeletes.v1`에 쌓았다가 다음 동기화 때 보낸다.
- 스키마 변경은 Supabase MCP의 `apply_migration`으로 한다. 변경 후에는 `get_advisors(security)`를 확인한다. 앱에 들어 있는 publishable key는 공개되어도 되는 키다. service_role 키는 절대 앱에 넣지 않는다.
- 무료 플랜 프로젝트는 쓰지 않으면 **휴면**한다. 이때 MCP SQL이 `password authentication failed`로 실패한다. `https://pzudtqscufvvjkivxlwu.supabase.co/auth/v1/health`에 요청을 보내 깨운 뒤 다시 시도한다.

## 3. 피드백 반영과 수정

- 피드백 하나를 반영할 때 그 피드백에 필요한 만큼만 바꾼다. 관련 없는 리팩터링을 섞지 않는다.
- 순서는 다음과 같다.
  1. 피드백을 재현하는 테스트를 `tests/`에 먼저 추가한다. 예: "`출고 사과 3`이 메모로 들어간다".
  2. `src/logic.js`를 고쳐 그 테스트를 통과시킨다.
  3. `npm test`를 돌려 전체가 통과하는지 확인한다.
  4. 에뮬레이터나 폰에서 실제 화면을 확인한다(아래 "에뮬레이터 테스트").
- 새로 알아들어야 할 단어(예: "반품", "불량")는 `src/logic.js`의 `TYPE_WORDS` 같은 표에 추가한다. 조건문을 늘리지 않는다. 용어·분류는 표 한 곳에서 관리한다.
- 받은 피드백과 반영 내용은 `FEEDBACK.md`(없으면 만든다)에 `날짜 | 요청 | 조치 | 상태` 형식으로 한 줄씩 남긴다. 반영하지 않기로 한 것도 이유와 함께 적는다.
- 배포된 앱의 JS만 바뀌는 수정은 EAS Update로 스토어 재심사 없이 내보낼 수 있다. 네이티브 모듈이나 `app.json` 권한이 바뀌면 새 빌드가 필요하니 사용자에게 알린다.

### 저장 데이터 호환 (중요)

- 저장 키에는 버전이 붙어 있다(`entries.v1`, `settings.v1`). 기록의 형태(필드)를 바꿀 때는 **기존 데이터를 읽어 새 형태로 옮기는 마이그레이션**을 함께 작성한다. 키만 바꿔서 옛 기록을 버리면 안 된다.
- 기존 기록에 없는 새 필드는 읽을 때 기본값으로 처리한다. 옛 데이터 때문에 화면이 죽으면 안 된다.

## 에뮬레이터 테스트 (Orca + Windows)

이 PC(HP EliteDesk 800 G1, i5-4670)에서 겪은 것들이다.

- Android SDK: `%LOCALAPPDATA%\Android\Sdk`. `adb`는 PATH에 없으니 `platform-tools\adb.exe` 전체 경로로 실행한다.
- AVD `Medium_Phone_API_37.0`은 기본 GPU 설정으로는 부팅이 멈춘다. 다음처럼 직접 띄운 뒤 `orca emulator attach emulator-5554`로 연결한다.
  `emulator -avd Medium_Phone_API_37.0 -no-snapshot-load -gpu swiftshader_indirect -no-boot-anim -no-audio`
  첫 부팅은 약 4분 걸린다. 가속에는 AEHD 드라이버(설치됨)와 BIOS VT-x가 필요하다.
- 느려서 "Pixel Launcher isn't responding" 창이 뜰 수 있다. `adb shell settings put global hide_error_dialogs 1`로 숨기고 애니메이션 배율도 0으로 끈다.
- `orca emulator type`은 **영문(ASCII)만** 입력된다. 이 PC에서는 단어 단위로 끊어 천천히 입력해야 글자가 섞이지 않는다.
- **한글 입력**은 PC 클립보드를 쓴다. `Set-Clipboard "입고 사과 10박스"`로 넣으면 에뮬레이터 클립보드에 자동으로 동기화된다. 입력칸을 탭한 뒤 `input keycombination 113 29`(전체 선택), `keyevent 67`(지우기), `keyevent 279`(붙여넣기) 순서로 보낸다. 사용자 클립보드를 덮어쓰므로 시작 전에 백업하고 끝나면 되돌린다. ADBKeyBoard는 Android 37에서 동작하지 않는다.
- 화면 아래 항목은 고정된 "메일 보내기" 버튼에 가려진다. 그대로 탭하면 Gmail이 열리니 먼저 스크롤한다. 에뮬레이터 Gmail에는 계정이 없으므로 `am force-stop com.google.android.gm`으로 닫는다.
- 네트워크 끊김 테스트: `adb shell svc wifi disable` / `svc data disable`. adb reverse로 연결된 Metro는 그대로 동작한다.
- PowerShell 5.1은 외부 프로그램에 넘기는 JSON의 따옴표를 깨뜨린다. 스크롤은 `orca emulator gesture` 대신 `orca emulator exec --command "input swipe 540 1800 540 600 300"`을 쓴다.
- 화면 글자를 확인할 때는 `orca emulator ax --json`을, 눈으로 볼 때는 `adb exec-out screencap -p`를 쓴다.
- 앱 데이터 초기화는 `adb shell pm clear host.exp.exponent` 후 `adb shell am start -a android.intent.action.VIEW -d exp://127.0.0.1:8081 host.exp.exponent`로 다시 연다(`adb reverse tcp:8081 tcp:8081` 필요). 다시 열면 개발자 메뉴가 뜨니 Continue를 누르고 뒤로가기로 닫는다.
- 에뮬레이터에는 Google 계정이 없어서 메일 발송은 Gmail 앱이 열리는 것까지만 확인할 수 있다. 메일 본문은 `reportHtml` 테스트와 실제 폰으로 확인한다.

## 하지 말 것

- 사용자 승인 없이 유료 서비스, 서버, 로그인 기능을 추가하는 것
- `stock_entries`에 anon용 RLS 정책이나 직접 권한을 여는 것 (접근은 RPC로만)
- 저장 형식을 바꾸면서 마이그레이션 없이 기존 기록을 버리는 것
- 화면 코드(`App.js`)에 파싱·집계 로직을 넣는 것
- 테스트 없이 `src/logic.js`의 규칙을 바꾸는 것
