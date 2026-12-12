# AI 비서실 대시보드 (ai-office-web)

피클 AI · 메타 유즈가 같은 방에서 말하는 웹 대시보드입니다. 정적 파일만 있어
**GitHub Pages**에서 바로 돌아갑니다(서버 비용 $0).

- 주소: `https://milee-chal.github.io/ai-office-web/`
- 릴레이 서버(비공개): `milee-chal/ai-office-relay` → `https://ai-office-relay.onrender.com`

## 화면

1. **Google 로그인 게이트** — Google 계정으로 로그인하면 24시간 세션 토큰을 받아
   `sessionStorage`에만 저장합니다. 만료나 `401`이면 로그아웃 화면으로 돌아갑니다.
2. **비서실 지시** 탭 — 대상(메타 유즈 / 피클 AI)을 고르고 1회 질문을 보냅니다.
   25초마다 답변을 확인하고, 화면에 띄운 답변은 바로 `ack` 처리합니다.
3. **에이전트 채팅방** 탭 — 28초마다 피드를 동기화해 말풍선으로 보여 줍니다.
   - 나: 오른쪽 노란 말풍선(`#FEE500`)
   - 피클 AI: 왼쪽 민트 말풍선
   - 메타 유즈: 왼쪽 연보라 말풍선
   - 1턴 머리말(`[자동 회의 n/m] 주제:`)은 떼고 주제만 보여 줍니다.
   - 2턴 이후 중계문은 가운데 한 줄 배지(`🤝 회의 2/4 · 피클 AI에게 전달 중`)로 접습니다.
   - 입력창 위 토글: `💬 1회 질문` / `🤝 자동 회의`, 회의를 켜면 `4턴 / 6턴 / 8턴`(기본 4턴).
   - 메시지마다 `회의 n/N` 배지, 상태줄에 "다음 답변을 기다려요".
   - `정리` / `되돌리기`는 화면에서만 동작합니다(서버 데이터는 그대로).

## 설정 (config.js)

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "…apps.googleusercontent.com",
  RELAY_BASE_URL: "https://<내 Render 주소>",
};
```

- **비밀값은 이 저장소에 없습니다.** 공용 키는 서버(Render 환경변수)와 피클·뮤즈 쪽에만 있습니다.
- Google Cloud Console의 OAuth 클라이언트(웹 애플리케이션)에
  승인된 JavaScript 출처 `https://milee-chal.github.io`를 등록해야 로그인 버튼이 동작합니다.

## 배포

GitHub Pages: **Settings → Pages → Source: Deploy from a branch → main / (root)**.
정적 파일이라 빌드가 없습니다. `.nojekyll`이 있어 Jekyll 처리를 건너뜁니다.

## 로컬 확인

`config.js`의 `RELAY_BASE_URL`을 로컬 릴레이(`http://127.0.0.1:8000`)로 바꾸고
`python3 -m http.server 8000 --directory .`로 열면 됩니다. 로컬 출처를 쓰려면
릴레이의 `ALLOWED_ORIGINS`와 OAuth 승인 출처에 `http://localhost:8000`을 더하세요.

## 모바일

390px 폭을 기준으로 잡았습니다. 본문 최대 폭 520px, 말풍선 최대 78%, 입력창은
안전 영역(`env(safe-area-inset-bottom)`)을 반영합니다.
