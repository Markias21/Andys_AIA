/**
 * 화면에 보여줄 기술적 지표와 베타. engine/indicators.py, engine/service.py 와 같은 값을 낸다.
 * 두 쪽의 결과가 같은지는 tests/fixtures/stock.json 으로 양쪽 테스트가 확인한다.
 * 값이 없는 날은 null 이다.
 */

const MACD = { short: 12, long: 26, signal: 9 };
const RSI_WINDOW = 14;
const BETA_WEEKS = 104;
const MIN_BETA_WEEKS = 52;
const DAY_MS = 86_400_000;

export function sma(values, window) {
  let sum = 0;
  return values.map((value, index) => {
    sum += value - (index >= window ? values[index - window] : 0);
    return index >= window - 1 ? sum / window : null;
  });
}

export function macd(close) {
  const [fast, slow] = [ema(close, MACD.short), ema(close, MACD.long)];
  const line = slow.map((value, index) => (value === null ? null : fast[index] - value));
  return { line, signal: ema(line, MACD.signal) };
}

export function rsi(close) {
  const change = close.map((value, index) => (index === 0 ? null : value - close[index - 1]));
  const part = (sign) => smooth(change.map((value) => (value === null ? null : Math.max(sign * value, 0))), 1 / RSI_WINDOW, RSI_WINDOW);
  const [gain, loss] = [part(1), part(-1)];
  return gain.map((value, index) => (value === null || value + loss[index] === 0 ? null : (100 * value) / (value + loss[index])));
}

const ema = (values, span) => smooth(values, 2 / (span + 1), span);

/** 지수 평균. 값이 required 개 쌓이기 전은 비워 둔다. */
function smooth(values, weight, required) {
  let average = null;
  let count = 0;
  return values.map((value) => {
    if (value === null) return null;
    average = average === null ? value : average + weight * (value - average);
    count += 1;
    return count >= required ? average : null;
  });
}

/** 최근 2년의 주간 수익률로 계산한 베타. bars 는 {date, adjusted} 의 날짜순 배열이다. */
export function beta(bars, benchmark) {
  const index = new Map(benchmark.map(({ date, adjusted }) => [date, adjusted]));
  const weeks = new Map(); // 금요일에 끝나는 주마다 마지막 값
  for (const { date, adjusted } of bars) {
    if (index.has(date)) weeks.set(Math.floor((Date.parse(date) / DAY_MS + 5) / 7), [adjusted, index.get(date)]);
  }
  const returns = [];
  for (const [week, [stock, market]] of weeks) {
    const before = weeks.get(week - 1);
    if (before) returns.push([stock / before[0] - 1, market / before[1] - 1]);
  }
  const recent = returns.slice(-BETA_WEEKS);
  if (recent.length < MIN_BETA_WEEKS) return null;
  const mean = [0, 1].map((side) => recent.reduce((sum, pair) => sum + pair[side], 0) / recent.length);
  const covariance = recent.reduce((sum, [stock, market]) => sum + (stock - mean[0]) * (market - mean[1]), 0);
  const variance = recent.reduce((sum, [, market]) => sum + (market - mean[1]) ** 2, 0);
  return variance === 0 ? null : covariance / variance;
}
