# Andys_AIA

개인용 액티브 투자 도우미. 시장과 종목의 지표를 보고, 매매 전략을 과거 데이터로 시험한다.
한국(코스피, 코스닥)과 미국의 주식과 ETF를 일봉으로 다룬다.

## 실행

Python 3.12 이상이 필요하다.

```bash
pip install -r requirements.txt   # 처음 한 번
python -m engine                  # 브라우저에서 http://127.0.0.1:3200 이 열린다
```

이 PC의 브라우저에서만 접속할 수 있다. API 키는 필요 없고, 즐겨찾기를 쓸 때만 로그인한다.

상단의 '종목 찾기'에서 산업별 종목 목록을 시가총액, 매출성장률, 영업이익률 순서로, '전망'에서 애널리스트의 목표주가로 본 상승여력 순서로 볼 수 있다.

## 휴대폰에서 보기

https://markias21.github.io/Andys_AIA/ 에 PFmanager, PIA와 같은 계정으로 로그인한다. PC가 꺼져 있어도 볼 수 있다.
종목 화면의 별 단추로 즐겨찾기에 추가하면 다음 자동 수집 때(늦으면 몇 시간 뒤) 백테스트까지 계산되고, 이후 장이 마감될 때마다 갱신된다.

처음 한 번 필요한 설정
1. GitHub 저장소의 Settings → Pages → Source를 'GitHub Actions'로 바꾼다.
2. 테이블과 함수를 Supabase에 만든다. `supabase/`를 고쳤을 때도 다시 실행한다.

```bash
supabase db query --remote=<프로젝트 ref> -f supabase/schema.sql
supabase functions deploy aia-stock --remote=<프로젝트 ref> --use-api
supabase functions deploy aia-collect --remote=<프로젝트 ref> --use-api --no-verify-jwt
supabase functions deploy aia-notify --remote=<프로젝트 ref> --use-api --no-verify-jwt
```

공개 저장소의 예약 작업은 60일 동안 커밋이 없으면 GitHub가 멈춘다. 저장소의 Actions 탭에서 다시 켤 수 있다.

## 테스트

```bash
python -m unittest discover -t . -s tests   # Python
npm test                                    # Supabase 함수 (Node 22 이상)
```

설계는 [ARCHITECTURE.md](ARCHITECTURE.md), 결정한 이유는 [Decisions.md](Decisions.md)에 있다.
