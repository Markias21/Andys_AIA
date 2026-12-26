# Andys_AIA

개인용 액티브 투자 도우미. 시장과 종목의 지표를 보고, 매매 전략을 과거 데이터로 시험한다.
한국(코스피, 코스닥)과 미국의 주식과 ETF를 일봉으로 다룬다.

## 실행

Python 3.12 이상이 필요하다.

```bash
pip install -r requirements.txt   # 처음 한 번
python -m engine                  # 브라우저에서 http://127.0.0.1:3200 이 열린다
```

이 PC의 브라우저에서만 접속할 수 있다. API 키나 로그인은 필요 없다.

## 테스트

```bash
python -m unittest discover -t . -s tests
```

설계는 [ARCHITECTURE.md](ARCHITECTURE.md), 결정한 이유는 [Decisions.md](Decisions.md)에 있다.
