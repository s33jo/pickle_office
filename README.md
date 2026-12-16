# 🥒 합동 비서실 · Pickle Joint Office

**피클 · 제미나이 · 지피티 · 클로드 · 퍼플렉시티 · 뮤즈**(+직접 추가하는 커스텀 AI)에게 **한 번에 지시**하고, 각 AI가 남긴 답변을 **나란히 비교**하는 실시간 합동 사무실이에요.

빌드 도구 없이 **순수 HTML + CSS + ES Module JavaScript**로만 만들었고, 그대로 **GitHub Pages**에 올려 쓸 수 있어요.

- 배포 주소: <https://s33jo.github.io/pickle_office/>
- 저장소: <https://github.com/s33jo/pickle_office>
- 페이지를 열면 **합동 비서실 기본 실시간 DB**(`https://pickle-office-85755-default-rtdb.firebaseio.com`)에 자동으로 연결돼요. 따로 설정할 것이 없어요.
- 다른 DB를 쓰고 싶거나 이 브라우저만의 데모로 쓰고 싶으면 **⚙️ DB 설정**에서 주소를 바꾸거나 **로컬 데모로 되돌리기**를 눌러요. (그 선택이 기본 DB보다 우선해요.)

---

## 주요 기능

| 기능 | 설명 |
| --- | --- |
| 🎯 **AI 멤버 보드 (6개 + 커스텀)** | 피클 🥒 · 제미나이 ✨ · 지피티 🤖 · 클로드 🟠 · 퍼플렉시티 🧭 · 뮤즈 🎨 카드에 담당 역할, 현재 상태(**대기중 / 작업중 / 답변완료**), 최근 지시, 답변·결과 요약, 최근 업데이트 시간을 실시간 표시 |
| 📢 **통합 지시창 (브로드캐스트)** | 지시 내용을 한 번 입력하고 대상 AI를 체크박스로 골라(기본: 전체 선택) 보내면, 선택한 모든 AI 슬롯에 지시가 동시에 배정돼요. `Ctrl/⌘ + Enter`로도 보낼 수 있어요 |
| 📋 **AI별 지시문 원클릭 복사** | 멤버 카드·비교 슬롯·답변 작성창의 **📋 지시문 복사** 버튼을 누르면, 해당 AI 이름·역할과 지시 내용이 담긴 프롬프트가 클립보드에 복사돼요. 실제 Gemini / ChatGPT / Claude / Perplexity / Muse 창에 붙여넣고, 돌아온 답변을 ‘답변 작성’에 다시 붙여넣으면 돼요 |
| ✍️ **슬롯 상태 업데이트 · 답변 저장** | 각 AI 슬롯(또는 AI를 쓰는 사람/탭)이 상태를 **대기중 → 작업중 → 답변완료**로 바꾸고 답변/결과를 남길 수 있어요. 비교 슬롯의 상태 배지(셀렉트)로 바로 바꾸거나 ‘답변 작성’ 창에서 답변과 함께 저장해요 |
| ⚖️ **실시간 비교 뷰** | 같은 지시에 대해 6개 AI가 남긴 답변을 나란히 비교해요. 대상이 아닌 AI는 ‘대상 아님’으로 표시되고, 지시별 답변 완료 수(예: `답변 4/6`)를 보여줘요 |
| 🗂️ **지시 기록** | 보낸 지시가 시간순으로 쌓이고, 항목을 누르면 위 비교 화면에서 그 지시를 다시 볼 수 있어요. 지시 삭제도 가능 |
| ⚙️ **멤버 관리 (켜기/끄기 · 커스텀 AI)** | 기본 6개 AI를 켜거나 꺼서 지시 대상·보드·비교 화면에서 빼거나 다시 넣을 수 있어요. **＋ 커스텀 AI 멤버 추가**(이름·이모지·역할)도 가능하고, 추가한 멤버는 다른 6개와 똑같이 지시 대상 선택·지시문 복사·상태·답변 비교가 돼요. (총 최대 12개) |
| 💬 **합동 메모 · 브리핑 피드** | 메모/공지/브리핑 종류를 골라 글을 남기고, 종류별 필터로 모아 봐요. 같은 방의 피클끼리 실시간 공유돼요 |
| 👤 **내 피클 프로필 · 참여 현황** | 피클 이름(예: 미농구), 담당자, 한마디, 내 상태(대기중/작업중/휴식)를 이 브라우저에 저장해 표시. 지금 사무실에 접속해 함께 쓰는 피클(사람) 목록도 실시간으로 보여요 |
| 🔗 **방 코드 분리** | `?room=방코드` 주소나 헤더의 방 배지로 방을 바꾸면 방마다 지시·답변·멤버 설정·메모가 완전히 분리돼요. 초대 링크 복사 지원 |
| ⚙️ **DB 연결 설정 모달** | `databaseURL` 문자열만 또는 `firebaseConfig` JSON/JS 객체 전체를 붙여넣으면 연결을 확인한 뒤 실시간 DB 모드로 전환. 언제든 로컬 데모로 되돌리기 가능 |
| 📱 **반응형 부티크 살롱 레이아웃** | 모바일·태블릿·데스크톱 모두 보기 좋은 딥 그린 × 샴페인 골드 × 아이보리 톤 레이아웃, 상태·종류별 배지 구분 |

---

## 파일 구성

```
pickle-office/   (GitHub 저장소: pickle_office)
├── index.html   # 페이지 마크업 (멤버 보드, 통합 지시창, 비교, 지시 기록, 피드, 다이얼로그)
├── styles.css   # 라이트 대시보드 스타일 + 반응형 + 상태 배지 색상
├── app.js       # Firebase Realtime Database 연동 + 로컬 데모 모드(localStorage) + UI 로직
└── README.md    # 이 문서 (배포·Firebase 설정 안내)
```

외부 의존성은 **공식 Firebase JS SDK(v10.14.1 modular, gstatic CDN)** 하나뿐이에요. 프레임워크나 빌드 단계가 없어요. (글꼴만 Google Fonts에서 불러와요.)

---

## 디자인 콘셉트 — 프라이빗 부티크 살롱

6개 AI를 **프라이빗 부티크 살롱의 진열 쇼케이스**처럼 보여 주는 콘셉트예요. 기능·데이터 구조·Firebase 연동은 그대로이고, 겉모습과 색·타이포그래피만 바뀌었어요.

| 요소 | 적용 |
| --- | --- |
| **컬러** | 딥 브리티시 레이싱 그린 `#006039` · `#082419` · `#0d3324` (상단 바·액션·선택 상태), 샴페인 골드 `#C8A253` · `#D4AF37` · `#E8D49E` (헤어라인·문장(紋章)·배지·주요 버튼 테두리), 웜 아이보리 `#FAF8F3` · `#F3EFE6` (카드·답변 영역), 잉크 `#18201C` (본문) |
| **타이포그래피** | 제목·멤버 이름·지시문은 `Cormorant Garamond` + `Noto Serif KR` (에디토리얼 세리프), UI·답변 본문은 `Pretendard` / `Noto Sans KR` |
| **헤더** | 딥 그린 살롱 입구, 골드 헤어라인, 모노그램 문장(紋章), `PRIVATE SALON` 오버라인 |
| **멤버 보드** | 각 AI = **유리·골드 트림 진열 쇼케이스(vitrine)** — 상단 골드 그라데이션 트림, 내부 헤어라인 프레임, 세리프 명판, 정제된 상태 배지 |
| **비교 보드** | 선택한 지시는 딥 그린 **커미션 플라크**, 각 AI 슬롯은 골드 트림 쇼케이스 |
| **상태 배지** | 대기중(뉴트럴) · 작업중(딥 그린 + 샴페인 레터링) · 답변완료(샴페인 골드 플라크) |
| **유지된 기능** | 방 코드 전환(`?room=`), 멤버 켜기/끄기·커스텀 AI 추가/삭제, 통합 지시, 지시문 원클릭 복사, 6슬롯 비교, 합동 메모, 실시간 동기화, `[hidden]` 표시 규칙, 모든 DOM ID |

---

## 1. 로컬에서 미리 보기

정적 파일이라 아무 정적 서버로 열면 돼요. (ES Module과 CDN 동적 import를 쓰므로 `file://`로 직접 여는 것보다 로컬 서버를 권장해요.)

```bash
cd pickle-office
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080/ 열기
```

- 이 상태에서는 **로컬 데모 모드**로 동작해요. 데이터는 이 브라우저의 `localStorage`에만 저장돼요.
- 아직 보낸 지시가 없을 때 비교 화면의 **예시 지시로 둘러보기** 버튼을 누르면 6개 AI의 예시 답변(일부 완료·일부 작업중·일부 대기중)으로 화면을 바로 둘러볼 수 있어요.
- 같은 브라우저에서 탭을 두 개 열면 `storage` 이벤트로 서로 실시간처럼 동기화되는 모습도 볼 수 있어요. (탭마다 접속 피클은 하나씩으로 표시돼요.)

---

## 2. GitHub Pages 배포

이미 배포되어 있어요: <https://s33jo.github.io/pickle_office/>

- 저장소의 `main` 브랜치와 **같은 내용의 `gh-pages` 브랜치**가 함께 있으며, 현재 Pages 게시 소스는 `gh-pages` 루트(`/`)로 설정되어 있어요. (`gh-pages` 브랜치가 있으면 GitHub Pages가 자동으로 켜지기 때문이에요.)
- 게시 소스를 `main` / `/ (root)`로 바꾸고 싶다면 **Settings → Pages → Build and deployment → Branch**에서 `main` / `/ (root)`를 고르고 **Save**하면 돼요. (둘 중 어느 쪽을 골라도 사이트 내용은 같아요. 앞으로 수정할 때는 두 브랜치를 함께 업데이트하거나, `main`으로 바꾼 뒤 `gh-pages` 브랜치는 지워도 돼요.)

### 새로 배포하거나 다시 설정할 때

1. GitHub 저장소 **Settings → Pages**로 가요.
2. **Build and deployment → Source**에서 **Deploy from a branch**를 고르고, **Branch**를 `main` / `/ (root)`로 설정한 뒤 **Save**를 눌러요.
3. 1~2분 뒤 `https://<본인-아이디>.github.io/pickle_office/` 주소로 열려요.

### 명령줄로 올리기

```bash
cd pickle-office
git init
git add .
git commit -m "feat: 합동 비서실(Pickle Joint Office) 웹페이지"
git branch -M main
git remote add origin https://github.com/s33jo/pickle_office.git
git push -u origin main
```

### CLI로 Pages 켜기 (gh)

```bash
gh api --method POST repos/s33jo/pickle_office/pages \
  -f 'source[branch]=main' -f 'source[path]=/'
```

> 💡 방 코드는 주소 뒤에 `?room=방코드`로 붙어요. 예: `https://s33jo.github.io/pickle_office/?room=office`
> 헤더의 **방 배지**를 누르면 방 코드를 바꾸거나 **초대 링크를 복사**할 수 있어요. 그 링크를 다른 피클에게 전달하면 같은 방으로 들어와요.

---

## 3. Firebase Realtime Database (기본 연결 · 직접 만들기)

**이 페이지는 이미 합동 비서실 기본 DB(`https://pickle-office-85755-default-rtdb.firebaseio.com`)에 자동으로 연결돼요.** 아래 3-1~3-5는 다른 Firebase 프로젝트를 직접 만들어 쓰고 싶을 때만 필요한 절차예요.

기본 DB 대신 다른 DB를 쓰려면: **⚙️ DB 설정** → 주소 입력 → **연결하고 저장**. 저장한 주소는 그 브라우저의 `localStorage`에 남고, 기본 DB보다 우선해요. 반대로 기본 DB 연결을 끄려면 같은 모달의 **로컬 데모로 되돌리기**를 눌러요. (다시 연결하려면 DB 설정 모달의 **기본 DB로 다시 연결** 버튼을 눌러요.)

Firebase 프로젝트는 무료 **Spark(스파크) 플랜**만으로 충분해요. (2026년 기준 무료 범위: Realtime Database 동시 연결 100개, 저장 1GB, 다운로드 10GB/월 — 소규모 피클 팀에는 넉넉해요.)

### 3-1. 프로젝트 만들기

1. <https://console.firebase.google.com/>에 본인 Google 계정으로 로그인하고 **프로젝트 추가**를 눌러요.
2. 프로젝트 이름(예: `pickle-office`)을 정하고, Google Analytics는 켜지 않아도 돼요. **만들기**를 눌러요.

### 3-2. Realtime Database 만들기

1. 왼쪽 메뉴에서 **Build → Realtime Database**로 가요.
2. **데이터베이스 만들기(Create Database)**를 눌러요.
3. 데이터베이스 위치는 가까운 곳(예: `asia-southeast1` 싱가포르, `asia-northeast1` 도쿄 등)을 골라요. (이 페이지에는 어디든 상관없어요.)
4. **보안 규칙**은 처음에 **테스트 모드로 시작**을 골라요. (30일 뒤 만료되니, 아래 3-4의 규칙을 그대로 넣어 두는 걸 권장해요.)

### 3-3. 웹 앱 설정값 확인

1. 프로젝트 설정(왼쪽 위 ⚙️ **프로젝트 설정**) → **일반** 탭 → **내 앱**에서 웹 앱(`</>`)을 하나 추가해요.
2. 앱 등록 후 보이는 `firebaseConfig` 객체를 복사해요. 예:

```json
{
  "apiKey": "AIza...",
  "authDomain": "pickle-office-xxxx.firebaseapp.com",
  "databaseURL": "https://pickle-office-xxxx-default-rtdb.asia-southeast1.firebasedatabase.app",
  "projectId": "pickle-office-xxxx",
  "storageBucket": "pickle-office-xxxx.firebasestorage.app",
  "messagingSenderId": "123456789012",
  "appId": "1:123456789012:web:abcdef123456"
}
```

> `databaseURL`은 **Realtime Database** 화면 상단에 표시되는 `https://…firebaseio.com` 또는 `https://…firebasedatabase.app` 주소예요.
> **databaseURL만 있어도 페이지는 동작해요.** `firebaseConfig` 전체를 붙여넣어도 돼요.

### 3-4. 보안 규칙 (Rules) 설정 — 꼭 확인하세요

Realtime Database의 **Rules** 탭에서 아래 규칙을 붙여넣고 **게시(Publish)**를 눌러요. (기본 DB `pickle-office-85755`도 이 규칙으로 맞춰져 있어야 페이지가 읽고 쓸 수 있어요.)

```json
{
  "rules": {
    "rooms": {
      "$room": {
        ".read": true,
        ".write": true
      }
    }
  }
}
```

- 이 페이지는 `rooms/{방코드}/instructions`, `rooms/{방코드}/responses`, `rooms/{방코드}/members`, `rooms/{방코드}/notes`, `rooms/{방코드}/presence` 경로만 사용해요.
- 위 규칙은 **방 코드와 databaseURL을 아는 사람은 누구나 읽고 쓸 수 있는** 간단한 구조예요. 공개된 웹페이지에 Firebase 설정이 붙으면 인터넷의 누구든 접근할 수 있으므로:
  - 비밀번호, 연락처, 주민번호 같은 **민감한 개인정보는 적지 마세요.**
  - 필요하면 다른 사람이 추측하기 어려운 **방 코드**를 사용하세요. (방 코드가 사실상 공유 비밀키 역할을 해요.)
  - 테스트 모드 규칙은 30일 후 만료되니 위 규칙으로 바꿔 두세요.
  - 더 강한 접근 제어가 필요하면 Firebase Authentication(익명 로그인 등)을 켜고 규칙에 `auth != null`을 추가하는 방법이 있지만, 이 페이지는 `databaseURL`만으로 바로 연결하는 간단한 모드를 기준으로 만들어졌어요.

### 3-5. 페이지에서 연결하기

1. 배포된(또는 로컬) 페이지를 열어요.
2. 헤더의 **⚙️ DB 설정** 버튼(또는 **모드 배지**, 노란 배너의 **Firebase 연결하기**)을 눌러요.
3. 열린 **실시간 DB 연결 설정** 모달의 입력칸에 `databaseURL`만 붙여넣거나, 위 `firebaseConfig` 객체(또는 `const firebaseConfig = { ... };` 전체)를 그대로 붙여넣어요.
4. **연결하고 저장**을 누르면 연결을 확인한 뒤 페이지가 새로고침되면서 **실시간 연결됨** 상태로 바뀌어요.
5. 이제 다른 사람이 **같은 방 코드**의 페이지를 열고 각자 프로필을 설정하면:
   - 참여 피클 현황(이름·상태·최근 활동)이 실시간으로 나타나고,
   - 통합 지시·각 AI의 상태와 답변·멤버 관리 설정·메모가 실시간으로 동기화돼요.
6. 설정은 **그 브라우저의 `localStorage`에만** 저장되고 기본 DB 설정보다 우선해요. 연결을 해제하려면 같은 모달의 **로컬 데모로 되돌리기**를 누르면 돼요. (Firebase에 저장된 데이터는 그대로 남아요.)

> 💡 Firebase 설정은 각자 브라우저에서 한 번만 넣으면 돼요. 팀원에게 설정값을 공유할 때는 비공개 채널을 이용하고, 가능하면 위 3-4의 규칙을 먼저 적용해 두세요.

---

## 4. 사용 방법 (한 번에 지시 → 답변 모으기 → 비교)

1. **내 프로필 설정** — 헤더의 `내 프로필`(또는 ‘내 피클 프로필’ 카드의 버튼)을 눌러 피클 이름, 담당자, 한마디, 상태를 저장해요. 지시와 메모의 ‘보낸 사람’ 이름으로 쓰여요.
2. **통합 지시 보내기** — **📢 통합 지시창**에 지시 내용을 입력하고, 아래 칩에서 지시할 AI를 체크해요(기본은 켜져 있는 모든 AI 선택, 오른쪽 `전체 선택`으로 한 번에 바꿀 수 있어요). **‘N개 AI에게 한 번에 지시하기’**를 누르면 선택한 모든 AI 슬롯에 지시가 배정되고, 비교 화면에 그 지시가 열려요.
3. **AI에 붙여넣을 지시문 복사** — 멤버 카드나 비교 슬롯의 **📋 지시문 복사**를 누르면 해당 AI의 이름·역할과 지시 내용이 담긴 프롬프트가 복사돼요. Gemini / ChatGPT / Claude / Perplexity / Muse(또는 피클) 창에 붙여넣어요.
4. **상태 바꾸기 & 답변 남기기** — 비교 슬롯의 상태 배지(대기중 / 작업중 / 답변완료)로 바로 상태를 바꾸고, AI가 답하면 **✍️ 답변 작성**을 눌러 받은 답변을 붙여넣고 상태를 `답변완료`로 저장해요. AI마다 다른 사람이 맡아 각자 자기 슬롯만 업데이트해도 돼요.
5. **비교하기** — **⚖️ 실시간 비교**에서 같은 지시에 대한 6개 AI의 답변을 나란히 보고, **🗂️ 지시 기록**에서 예전 지시를 눌러 다시 볼 수 있어요. 답변 완료 수(예: `답변 4/6`)로 진행 상황을 확인해요.
6. **멤버 관리** — AI 멤버 보드 오른쪽 위 **⚙️ 멤버 관리**에서 기본 6개 AI를 켜고 끄거나, **커스텀 AI 멤버**(이름·이모지·역할)를 추가/삭제할 수 있어요. 끈 멤버는 지시 대상 선택과 비교 슬롯에서 빠지고, 추가한 멤버는 다른 멤버와 똑같이 동작해요. (설정은 방의 모든 피클에게 공유돼요.)
7. **합동 메모 · 브리핑** — 오른쪽 아래 피드에서 종류(메모/공지/브리핑)를 골라 전달사항을 남겨요. `Ctrl/⌘ + Enter`로도 등록돼요.
8. **방 바꾸기·초대** — 헤더의 방 배지(`방 office ▾`)를 눌러 새 방 코드를 입력하거나 **초대 링크를 복사**해요. 주소의 `?room=방코드`만 바꿔도 다른 방이 돼요.

### 데이터 구조 (Firebase Realtime Database)

```
rooms/
  └── {방코드}/
        ├── instructions/{instructionId}
        │     # { text, targets: { pickle: true, gemini: true, ... }, createdBy, createdAt }
        ├── responses/{instructionId}/{memberId}
        │     # { status: idle|working|done, answer, updatedAt, updatedBy }
        ├── members/{memberId}
        │     # 기본 멤버: { role?, enabled? }  /  커스텀: { custom: true, name, emoji, role, enabled, createdAt }
        ├── notes/{noteId}
        │     # { kind: memo|notice|brief, text, author, authorOwner, createdAt }
        └── presence/{clientId}
              # { name, owner, tagline, status, joinedAt, lastActive }  ※ 접속 중일 때만 존재
```

- 기본 멤버 ID: `pickle`, `gemini`, `gpt`, `claude`, `perplexity`, `muse` (커스텀 멤버 ID는 `c…`로 시작해요.)
- `presence`는 접속할 때 등록되고, 탭을 닫거나 연결이 끊기면 `onDisconnect`로 자동 삭제돼요.
- 로컬 데모 모드에서는 같은 구조가 `localStorage`의 `pickle-office:demo:v1:{방코드}` 키에 저장돼요.

---

## 5. 보안·개인정보 메모

- 소스 코드에는 합동 비서실 기본 DB 주소(`databaseURL`)만 들어 있어요. API 키·개인정보는 들어 있지 않고, 사용자가 직접 넣은 설정은 그 브라우저의 `localStorage`에만 저장돼요.
- 기본 DB는 누구나 읽고 쓸 수 있는 규칙이라 **방 코드가 사실상 공유 열쇠**예요. 민감한 내용은 기본 DB에 남기지 마세요.
- 공개 GitHub Pages에 올라가는 것은 `index.html`, `styles.css`, `app.js`, `README.md` 뿐이에요. Firebase 설정 파일을 저장소에 커밋하지 마세요.
- Realtime Database에 입력하는 내용은 해당 방에 접근할 수 있는 사람(규칙에 따라 누구든)에게 보여요. 민감한 정보는 남기지 마세요.
- 외부 요청은 공식 Firebase JS SDK(CDN: `https://www.gstatic.com/firebasejs/10.14.1/...`)뿐이에요.

---

## 6. 문제 해결

| 증상 | 확인할 것 |
| --- | --- |
| 모드 배지가 `실시간 연결 중…` → `연결 대기 중…`으로 바뀜 | 인터넷 연결, `databaseURL` 오타, Firebase Realtime Database를 실제로 만들었는지 확인해요. |
| `보안 규칙 때문에 거부됐어요` 오류 | Realtime Database **Rules**에 위 3-4 규칙을 게시했는지 확인해요. (테스트 모드가 30일 후 만료됐을 수 있어요.) |
| `databaseURL이 없어요` 오류 | 붙여넣은 `firebaseConfig`에 `databaseURL`이 빠져 있어요. Realtime Database 화면에서 URL을 확인해 함께 넣어 주세요. |
| Firebase에 연결하지 못해 로컬 데모로 동작 | 브라우저가 CDN을 막고 있지 않은지, 광고 차단기·방화벽이 `gstatic.com`을 막지 않는지 확인해요. |
| GitHub Pages에서 404 | Settings → Pages의 Source/Branch가 `main` / `/ (root)`인지, 저장소 루트에 `index.html`이 있는지 확인해요. 반영까지 1~2분 걸려요. |
| 지시문을 붙여넣었는데 클립보드에 안 들어감 | 브라우저가 클립보드 권한을 막은 경우예요. 주소창 옆 권한을 허용하거나, 지시 내용을 직접 복사해 AI 창에 붙여넣으면 돼요. |
| 꺼 둔 멤버에게 지시하고 싶음 | AI 멤버 보드의 **멤버 관리**에서 그 멤버의 토글을 켜면 다시 지시 대상에 나타나요. |
| 방을 바꿨는데 예전 목록이 보임 | 방 코드가 달라지면 데이터도 완전히 분리돼요. 예전 데이터는 예전 방 코드(`?room=...`)에서 다시 볼 수 있어요. |

---

## 라이선스 / 사용

개인·소규모 팀 사용을 위한 간단한 정적 페이지예요. 자유롭게 고쳐서 써 주세요. 🥒
