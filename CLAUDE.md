# 코스피 데일리 — 유지보수 메모

개인용 한국 주식 분석 사이트(GitHub Pages). 사용자는 개발자가 아니고 이 저장소는 Claude 만 고친다.
사용자에게는 한국어로, 쉬운 말로, 한 일과 확인한 것 위주로 짧게 답한다. 고치면 바로 커밋·푸시(main)까지 한다.

## 전체 흐름

```
집 PC (Windows·Anaconda, 로그온 때 + 매일 18시)        이 저장소 = 사이트 (Pages: main 브랜치 루트)
  kospi.bat / kospi_update.bat                          index.html      로더. web/* 를 매번 no-cache 로 받아 실행 (빌드 없음)
    updater.py   저장소의 dashboard/*.py 로 자기 갱신     web/*.js, style.css   화면 (아래 표)
    collect.py   KRX(pykrx) → kospi.db                  journal/index.html    투자일지 (iframe 으로 #journal 에)
  study/index.html      공부 노트 (iframe 으로 #study 에, 투자일지와 같은 방식)
      reports.run()      네이버 리포트 → Firebase         data/**               PC가 올리는 공개 데이터 (손으로 고치지 않음)
      flows.update_all() 수급·파생·매크로 → kospi.db      dashboard/            집 PC 코드
      publish_site.main() build_site → data/** 커밋      .github/workflows/reports.yml   리포트 받기 (PC 없이: 사이트 버튼·평일 5번)
Firebase (Auth + Firestore) = 개인 데이터만: 로그인(구글), 관심종목, 리포트, 종목 수급, 투자일지, 그린 선, 사이트 버튼용 토큰
```

- 공개 데이터(data/)에는 개인 것이 없다. 관심종목과 거기서 나온 것(리포트·종목 수급)은 Firestore 에만 두고 로그인해야 읽힌다.
- 개인 정보(이메일·실명·PC 경로·KRX 아이디·다른 프로젝트 이름)는 코드·화면·로그·커밋에 남기지 않는다.
  GitHub 아이디는 주소라서 예외, Firebase 웹 설정값(web/core.js, journal/index.html)은 공개돼도 되는 값.

## 화면 (web/) — 한 전역 스코프를 나눠 쓰는 일반 스크립트 6개 (index.html FILES 순서), 읽는 순서대로

| 파일 | 내용 |
|---|---|
| core.js | 도구($·fmt·store), 상태 `S`, 로그인 `FB`(fbInit·관심종목), 데이터 읽기(loadChunk·loadRange·periodData·capIndex — 기간 바의 시총가중/동일가중 kd_wmode 따름, 홈 지수 차트·맨 위 숫자 줄의 동일가중판 eqIndex·eqMarket), 기간 바, lineChart(마우스 십자선·휠 확대·드래그 이동·focus)·xyChart·sortableTable·검색, 추세 밴드(fitBand·bandControls), 전 종목 지표 `universe()`(+퀀트 점수·시장 체력), 실시간 시세 `livePrices`(네이버 polling JSONP, 실패하면 종가) |
| stock.js | 종목 차트: candleView(일·주·월봉, 휠·드래그, 보조지표, 그린 선, 매물대는 보이는 구간·고가~저가 분배), 선/수익률 비교, PER·PBR 밴드, 종목 수급, viewStock·renderStock |
| market.js | 홈(viewHome·지수 추세·연속 등락 통계 streakStats·시장 체력·내 선 알림), 섹터(RRG, 표에 시총가중·동일가중 수익률 나란히, 섹터를 누르면 속한 종목 비교 차트 drawSectorCompare(기준일=100, 16종목까지 전부·많으면 시총 큰/많이 오른/많이 내린/전체 60, kd_seccmp), 종목별 수익률 막대), 수급·파생·매크로(viewFlow: 레버리지 ETF 리밸런싱 추정, 내재 vs 실현 변동성), 시뮬(viewSim: VKOSPI/EWMA σ × 2001~ 실제 분포 × 외국인 5일 분위 배수 × 감마·신용 가정 배수로 변동 폭, 비중 w0→w1·복구%로 자산 100 계산, 설정 kd_sim_*; 아래에 주식담보대출·신용 금리 이벤트 뉴스 목록 drawLoanNews, 홈 '새 소식' 띠 loanAlert, kd_loanseen) |
| lists.js | 스크리너(SF 필드·SPRESET·screenConds: 거르기·조건 칩·0종목 안내가 같이 씀. 섹터는 검색되는 comboBox, "main" 묶음만 늘 보이고 나머지는 [조건 더 보기](폰은 전부 접힘), 프리셋은 시장·섹터·이름을 안 건드림, 건 조건의 열이 표 앞쪽, 정렬은 S.scrSort 로 유지), 관심종목(지수 점선·실시간 현재가 30초 갱신), 리포트(prepReports·목표가 레이더·[지금 리포트 받기]) |
| ai.js | 오른쪽 아래 [Claude에게 묻기] → 집 PC 의 ask_server.py(127.0.0.1:8765)가 `claude -p`(사용자 Pro 구독, kospi 폴더의 CLAUDE.md·kospi.db·notes/)로 답함. PDF 는 pypdf·pdfplumber(없으면 ask_server.ensure_pkgs 가 설치, pillow<13 고정 — streamlit 충돌). 허용 도구는 ask_server.TOOLS(읽기·메모 쓰기·python/sqlite3·웹 검색 WebSearch/WebFetch) — 그 창에서는 허락 버튼이 안 뜨므로 새 도구는 여기에 넣어야 쓸 수 있음. 그 PC 브라우저에서만 연결됨. 오른쪽 사이드바(본문을 밀어냄, 너비 조절), 답하는 중에 보낸 질문은 대기열(AI.queue, 그때 보던 화면도 기억)에 두었다가 앞 답이 끝나면 차례로 보냄(✕ 로 빼기, 빈 칸에서 [멈춤]은 지금 답만 멈춤), Ctrl+Enter·[지금 보내기]는 앞 답을 멈추고 바로 보냄(ask_server 가 같은 대화 cid 의 돌던 claude 를 끔), 답이 갱신돼도 스크롤은 그대로(새 질문 올릴 때만 맨 아래로), 이미지는 Ctrl+V·끌어다 놓기·📎(긴 변 1800px 로 줄임, 최대 6장) → ask_server 가 PC 의 uploads/ 에 저장(30일 뒤 지움)하고 질문 끝에 경로를 붙여 Claude 가 Read 로 봄(v12 부터), 답에 나온 파일 경로(notes·uploads·charts·tmp 안의 md·txt·csv·json·이미지)는 누르면 창으로 열림(aiLinkFiles·aiFile → ask_server /file, 폴더 밖 경로는 막음, v13 부터), 지난 대화는 PC 의 chats/*.json (ask_server /chats·/chat·/chat/delete). Claude 가 그린 그래프는 PC 의 charts/<id>.json(형식은 kospi_claude.md) → 답의 `[[chart:id]]` 자리에 그림, [📈 그래프] 목록·크게 보기(오른쪽 축) (/charts·/chart). ask_server 는 30분마다 자기와 CLAUDE.md(kospi_claude.md) 를 저장소 것으로 갱신. ask_server VERSION 올리면 collect 가 옛 것을 끄고 새로 켬 |
| main.js | 화면 틀 `SHELL`(머리글·메뉴), 투자일지 iframe, ROUTES·route, boot |

- 새 메뉴: main.js 의 SHELL 에 링크 + ROUTES 에 view 함수. view 는 `app.innerHTML` 을 채우고, 로그인 상태에 따라 다시 그릴 함수는 `FB.listeners.push(fn); FB.ready.then(fn)`.
- 차트는 uPlot 1.6.30 (CDN). 만든 차트는 `S.charts` 에 넣어야 화면 이동 때 지워진다. 색은 CSS 변수(`css("--up")`): 오르면 빨강, 내리면 파랑.
- 기간 수익률의 기준 = 시작일 이하 마지막 거래일 종가 (periodData). 캔들은 그 다음 봉부터 보여 줘서 카드와 숫자가 같다.
- localStorage 키는 `kd_` 로 시작 (store.get/set). 사용자 설정을 지우지 않게 키 이름을 바꾸지 않는다.
- index.html 은 고칠 일이 거의 없다. 브라우저가 10분쯤 기억하므로 화면 틀·메뉴처럼 바뀔 수 있는 것은 main.js 에 둔다.

## 공부 노트 (study/index.html)

- 투자일지 파일을 바탕으로 만든 별도 게시판(종목·가격 기능 없음). 분야(category) + 상위 글(parent)로 트리, 태그·검색.
- 마크다운 확장(디자인 위키 기능 일부): `==형광펜==`, `[[다른 글 제목]]`, `> [!핵심]/[!메모]/[!주의]` 정보 패널, `::: 제목` … `:::` 접기, ```` ```mermaid ```` 플로우차트(mermaid 11.4.1 CDN), `##` 제목 3개 이상이면 목차. 글쓰기 칸 위 단추로도 넣음.
- 왼쪽 트리(renderTree): 분야 → 글 → 하위 글, ▸/▾ 접고 펼침(study_open 에 기억), 보고 있는 글의 상위는 자동으로 펼침, ＋ 로 하위 글·분야 새 글. 좁은 화면(760px 이하)은 ☰ 로 여닫음.
- 글쓰기 칸 = 옵시디언처럼 쓰면서 바로 보이는 편집기 web/cmlive.js(CodeMirror 6 묶음, 원본 tools/cm/entry.js → `cd tools/cm && npm i && npm run build`, 커서 없는 줄은 ##·**·==·[[ ]]·링크 주소·> 를 숨기고 •·체크칸·정보 패널·이미지로 보여 줌) + web/mdedit.js(투자일지와 같이 씀, 두 파일 모두 `<script src="../web/…?v=N" charset="utf-8">` — 고치면 v 올림). mdedit.liveEdit 이 숨긴 textarea 의 value·selectionStart·hidden 을 편집기와 이어 둬서 화면 코드는 body.value 를 그대로 씀, cmlive 가 없으면 예전 textarea 방식: Enter 로 목록·인용 이어 쓰기(빈 항목 Enter 면 끝/한 단계 바깥), Tab·Shift+Tab·→←단추 들여쓰기, 번호 자동 다시 매김, 목록·번호·체크·인용 단추, Ctrl+B/I/K, 붙여 넣은 •○ 글머리 → '- ', 쓰기/미리보기/나란히(md_mode 기억), 체크 목록 표시 mdTidy(hydrateImages 에서). 한글 조합 중엔 가로채지 않음.
- 삭제하면 하위 글은 지운 글의 상위로 올라감. main.js 의 viewStudy 는 투자일지와 같은 iframe id(jf)를 써서 테마·높이 알림을 같이 씀(메시지 type: study / study-top).

## 데이터 (data/, build_site.py · flowsite.py 가 만듦)

- `meta.json` {asof, first, chunks, vchunks, ochunks, obuckets, extra, built} — 화면은 이것부터 읽고 나머지 주소에 `?v=built` 를 붙인다.
- `px|vol/{Y2019|M2026-11}.json` {d, t, c[[...]]} 종가·거래량 전 종목. 지난 해는 연 파일, 올해는 월 파일.
- `ohlc/{0..15}/{Y|M}.json` {d,t,o,h,l,c,v}, `fund/{0..15}/…` {d,t,e,b}: 종목 하나만 볼 때 쓰는 묶음. 묶음 번호 = 종목코드 글자코드 합 % 16 (build_site.bucket = stock.js obucket).
- `stocks.json`, `home.json`, `flow|etf|macro|gex|fund_last.json`. 값이 없으면 null, 전부 null 인 배열은 null 하나.
- 형식을 바꾸면 화면(web)과 집 PC(dashboard)를 같은 커밋에 고치되, 집 PC가 새 형식으로 다시 올리기 전까지 옛 파일로도 화면이 깨지지 않게 한다.

## Firestore (규칙: 허용된 계정만 읽고 씀 — 규칙은 Firebase 콘솔에 있음)

`watchlist/{종목}` {name, market, favorite, track_reports, group, added} · `journal`, `journal_images` (투자일지) ·
`study` {title, category, parent, tags, body, cover, createdAt, updatedAt}, `study_images` (공부 노트) ·
`state/reports` {json 문자열: [{nid,date,t,broker,title,op,tp,pdf}], n, updated} · `state/report_job` {state, at, new, n, msg} ·
`state/sf_{종목}` {json} 종목 수급 · `state/drawings` {json} 차트에 그린 선 · `state/gh` {token} 사이트 버튼이 Actions 를 부를 때 쓰는 GitHub 토큰

## 집 PC 코드 (dashboard/) — 건드릴 때 꼭 지킬 것

- 집 PC는 `updater.py` 의 RAW 주소와 FILES 목록으로만 새 코드를 받는다. **dashboard/ 경로나 파일 이름을 바꾸지 않는다.**
  새 .py 를 추가하면 FILES 에 넣고, 첫 실행에서는 그 파일이 아직 없을 수 있으니(옛 updater 가 모름) 없어도 죽지 않게 한다.
  배치(.bat)는 자동으로 안 바뀐다 (NEW_ONLY 는 없을 때만 생성). 배치가 부르는 이름: `updater.py`, `collect.py`, `reports.py`.
- collect.py 를 직접 실행하면(__main__): 평일 16시 전이면 오늘 대신 직전 거래일까지만 받음(settled_day, 기다리지 않음), 마지막 완료(.last_full)가 최근 장 마감 자료 시각(평일 16시) 뒤면 KRX 로그인부터 전부 건너뜀(up_to_date, --force 로 강제), pykrx 는 처음 쓸 때 import(_LazyStock), `.running`(pid) 으로 겹쳐 돌기 방지(살아 있는 다른 실행이 있으면 끝날 때까지 기다림, 죽은 표시는 무시),
  자동 실행이 없으면 시작프로그램(kospi_update.cmd)과 매일 18시 작업을 만들어 둠(관리자 권한 불필요).
- 집 PC에 직접 들어가 볼 수 없는 때가 많다. 실패해도 다음 단계가 돌게(collect.step), 화면 출력은 `last_run.log` 에도 남는다.
- KRX 로그인은 collect.load_pykrx 가 실행마다 **한 번만** 한다(pykrx 는 거절되면 요청마다 또 로그인해서 하루 98번 두드린 적 있음, 2026-12-28 → 계정 잠김 위험). 거절 이유를 화면·last_run.log 에 찍고 .krx_fail 에 적어, .env 를 고치거나 20시간이 지나기 전엔 다시 안 함. 로그인이 안 돼도 가격·수급·옵션은 받아지고 공매도 잔고만 빠지며, 다시 로그인되면 빈 날부터 채운다. KRX·네이버는 요청 사이에 SLEEP 을 둔다 (줄이면 차단될 수 있음).
- GitHub 올리기는 git 없이 API 로: 바뀐 파일만, 1분 70개·1회 440개 제한(나머지는 다음 실행), 커밋 작성자는 site-bot.
  publish 는 data/** 만 올린다 (index.html·web 은 건드리지 않음). 원격에 남은 옛 파일은 지우지 않는다.
- `backfill_high_low` 는 예전에 고가·저가 없이 받은 날짜를 채우는 임시 작업(한 번에 700일, 사이트 올린 뒤에 돎). 2026-11-15 기준 약 2,000일 남음(2007~2014). 다 채워지면 지워도 된다.
- .env (집 PC에만): KRX_ID, KRX_PW, FIREBASE_API_KEY, FIREBASE_PROJECT_ID, JOURNAL_EMAIL, JOURNAL_PASSWORD, GITHUB_TOKEN, DRIVE_EXPORT_DIR(DB 백업 폴더, 선택)
- Claude Code 분석: 집 PC kospi 폴더에서 `Claude_분석.bat` → Claude Code. 안내는 dashboard/kospi_claude.md(collect.setup_claude_code 가 PC 의 CLAUDE.md 로 복사), 대화 메모는 PC 의 notes/ (저장소에 안 올라감). 사이트 연결은 ask_server.py(사이트 주소에서 온 JSON 요청만, localhost 만). **로그인 때 자동으로 켜지 않는다**(2026-12-05 사용자 요청): 사이트에서 [Claude에게 묻기]·보내기를 누를 때 `kospi-ask://` 주소(HKCU\Software\Classes, ask_server.setup_launch 가 등록·시작프로그램 kospi_ask.cmd 는 지움)로 켜지고, 사이트가 5분마다 /ping, 12분 동안 요청이 없고 답하는 중이 아니면 스스로 꺼짐(idle_watch).
- 리포트 버튼: 집 PC가 `publish_site.setup_actions()` 로 저장소 Secrets 4개와 `state/gh` 토큰을 한 번 넣는다 (토큰에 Actions·Secrets 읽기·쓰기 권한 필요).

## 고친 뒤 확인 (둘 다 인터넷·로그인 없이 돈다)

```
python tools/smoke.py HEAD -v     # 화면: 모든 메뉴를 열어 JS 에러 확인 + HEAD 와 글자·픽셀 비교 (Playwright, 4분). 의도한 변경만 달라야 함
python tools/pc_test.py HEAD      # 집 PC: 가짜 KRX·네이버·Firebase 로 이틀치 실행, HEAD 와 DB·data·Firebase 결과 비교 (1~2분)
python -m pyflakes dashboard/*.py tools/*.py && for f in web/*.js; do node --check $f; done
```
- 화면을 바꿨으면 /tmp/smoke_now 의 스크린샷을 직접 본다. 이 환경에서는 실제 사이트(github.io)와 집 PC에 접속이 안 될 수 있으니, 직접 확인 못 한 것은 그렇다고 말한다.
- 푸시하면 1분쯤 뒤 사이트에 반영되고(.nojekyll, 빌드 없음), 사용자는 새로고침만 하면 된다.

## 사용자가 정한 것 (뒤집지 말 것)

1. 답은 한국어·쉬운 말·짧게, 한 일과 확인한 것 위주. 확인 못 한 건 확인 못 했다고 말한다 — 안 되는 걸 된다고 해서 크게 화낸 적이 있음.
2. 사용자에게 kospi.bat 다시 돌리기·재부팅 같은 수작업을 반복해서 시키지 않는다 — 집 PC 코드는 updater·ask_server 자기 갱신으로 바뀌게 만든다. 매번 전부 다시 받는 것도 싫어함(up_to_date·fingerprint 로 건너뜀).
3. 집 PC에 원격 명령(device_bash)은 쓰지 않는다 — 사용자가 회사 PC 등에서 권한 주기 어렵다고 함. 확인은 파일 읽기(last_run.log·ask_server.log)로.
4. 증권사 API 를 붙이면 조회(잔고·체결)만. 주문 기능은 넣지 않는다.
5. 저장소 기록 지우기는 매달 data 정리(허락받음)만. 다른 기록 고쳐 쓰기·삭제는 먼저 묻는다.
6. 재구축 요청서 같은 문서는 사용자가 요청할 때만 고친다.
7. 시간은 사용자가 대응할 수 있게: 대출 뉴스 검색은 저녁(아침엔 대응 못 함).

## 알아 둘 것 · 남은 일

- 저장소는 data 커밋으로 한 달 100MB 넘게 커진다. 사용자 허락으로 매달 1일 클라우드 예약 작업이 data/·cal 생성 파일의 지난 버전만 지운다(git filter-repo, 코드 기록은 남김, 2026-12-01 첫 정리 128→96MB). GITHUB_TOKEN 은 워크플로 파일이 든 커밋을 못 올려서 Actions 로는 못 함.
- 일정 메뉴(viewCal: 달력·해석 EVINFO·TradingView 경제 일정 위젯 탭; 경제지표는 Actions tvcal.yml 이 2시간마다 cal/tv.json·tvinfo.json, 하루 한 번 tvhist.json(5년 발표치)·mkt.json(Yahoo S&P·나스닥·미10년) 으로 받아 둠; '지표 vs 시장 비교' 탭 viewCmp)와 홈 '다가오는 일정'(목록) = cal/events.json(FOMC·미국 CPI·고용·한은, covered 날짜까지) + 옵션 만기(계산). 매년 12월 초에 다음 해 일정을 공식 사이트에서 확인해 넣는다 (지금 2027년 말까지 들어 있음).
- 대출 이벤트 뉴스: Actions loan.yml(매일 19:17 KST, .github/scripts/loan.py)이 구글 뉴스 RSS 검색 → cal/loan.json {updated, items[{t,d,src,url,broker,rate,first}], errors}. 최근 90일, first = 처음 본 날.
- 해가 바뀌면 px/vol/ohlc/fund 의 지난해 월 파일(M2026-*)이 연 파일로 합쳐진다. 옛 월 파일은 원격에 남는다(지우는 기능 없음).
- 리포트는 Firestore 문서 하나(1MB 제한, 넘으면 오래된 것부터 버림). 관심종목이 수십 개로 늘면 종목별 문서로 나눠야 한다.
- 사용자가 말해 둔 다음 단계: 실시간 가격, 리포트 PDF → LLM 요약 에이전트(섹터 → 종목 구조), 포트폴리오 손익, 실적 캘린더, 스크리너 백테스트.
- 이어받을 땐 HANDOFF.md 가 있으면 먼저 읽는다.
