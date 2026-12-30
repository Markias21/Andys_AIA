/**
 * 지지선과 저항선(가로), 추세선(대각선). 최근 1년에 주가가 방향을 바꾼 가격으로 찾는다.
 *
 * 어떤 날의 고가(저가)가 앞뒤 며칠 중 가장 높으면(낮으면) 방향을 바꾼 날로 본다. 뒤의 며칠이 지나야
 * 알 수 있으므로 가장 최근의 며칠은 들어가지 않는다.
 */

const LOOKBACK_DAYS = 252;
const TURN_DAYS = 5;
const RANGE_DAYS = 20;
const MIN_TOUCHES = 2;
const LINES_PER_SIDE = 2;
const MIN_SPAN_DAYS = 20; // 추세선의 첫 점과 마지막 점은 한 달은 떨어져 있어야 한다
const TOUCH_WIDTH = 0.5; // 하루 평균 변동 폭의 절반 안에 들면 추세선에 닿은 것으로 본다
const CONFIRMING_TOUCHES = 3;
const MAX_DISTANCE = 10; // 지금 가격에서 하루 평균 변동 폭의 10배 넘게 떨어진 추세선은 쓰지 않는다

/**
 * 가까운 가격끼리 묶어 두 번 이상 나온 것만 쓴다.
 * @param {{high: number[], low: number[], close: number[]}} chart 날짜순 일봉
 * @returns {{price: number, touches: number, isSupport: boolean}[]} 지금 가격에서 가까운 것을 위아래로 두 개까지, 높은 가격부터
 */
export function supportLines(chart) {
  const [high, low, close] = [chart.high, chart.low, chart.close].map((values) => values.slice(-LOOKBACK_DAYS));
  if (close.length <= RANGE_DAYS) return [];
  const now = close.at(-1);
  const turns = [...turningPoints(high, Math.max), ...turningPoints(low, Math.min)].map(({ price }) => price).sort((a, b) => a - b);
  // 많이 출렁이는 종목은 넓게 묶는다.
  const lines = cluster(turns, averageRange(high, low, close))
    .filter(({ touches }) => touches >= MIN_TOUCHES)
    .map((line) => ({ ...line, isSupport: line.price < now }));
  const above = lines.filter(({ isSupport }) => !isSupport).slice(0, LINES_PER_SIDE);
  const below = lines.filter(({ isSupport }) => isSupport).slice(-LINES_PER_SIDE);
  return [...below, ...above].reverse();
}

/**
 * 저점끼리 이은 선과 고점끼리 이은 선. 첫 점부터 지금까지 종가가 뚫고 지나간 선은 버린다.
 * 남은 것 중 닿은 횟수가 가장 많은 선, 같으면 지금 가격에 가까운 선을 하나씩 고른다.
 * @returns {{isLow: boolean, isConfirmed: boolean, touches: (number | null)[], values: (number | null)[], slope: number}[]}
 *   touches 와 values 는 chart 의 날짜마다의 값. slope 는 하루에 움직이는 가격
 */
export function trendLines({ high, low, close }) {
  if (close.length <= RANGE_DAYS) return [];
  const from = Math.max(0, close.length - LOOKBACK_DAYS);
  const range = averageRange(high, low, close);
  const find = (values, best, isLow) => {
    const turns = turningPoints(values.slice(from), best).map(({ index, price }) => ({ index: index + from, price }));
    return bestTrend(turns, close, range, isLow);
  };
  return [find(high, Math.max, false), find(low, Math.min, true)].filter(Boolean);
}

function bestTrend(turns, close, range, isLow) {
  const tolerance = range * TOUCH_WIDTH;
  const last = close.length - 1;
  let best = null;
  for (const [order, first] of turns.entries()) {
    for (const second of turns.slice(order + 1)) {
      if (second.index - first.index < MIN_SPAN_DAYS) continue;
      const slope = (second.price - first.price) / (second.index - first.index);
      const at = (index) => first.price + slope * (index - first.index);
      const distance = Math.abs(close[last] - at(last));
      if (distance > range * MAX_DISTANCE) continue;
      const isBroken = close.some((price, index) => index >= first.index && (isLow ? at(index) - price : price - at(index)) > tolerance);
      if (isBroken) continue;
      const touched = turns.filter(({ index, price }) => index >= first.index && Math.abs(price - at(index)) <= tolerance);
      if (best && (touched.length < best.touched.length || (touched.length === best.touched.length && distance >= best.distance))) continue;
      best = { touched, distance, slope, at, start: first.index };
    }
  }
  if (best === null) return null;
  const { touched, slope, at, start } = best;
  const touches = Array(close.length).fill(null);
  for (const { index, price } of touched) touches[index] = price;
  return { isLow, isConfirmed: touched.length >= CONFIRMING_TOUCHES, touches, slope, values: close.map((_, index) => (index < start ? null : at(index))) };
}

/** @returns {{index: number, price: number}[]} */
function turningPoints(values, best) {
  return values.flatMap((price, index) => {
    const around = values.slice(Math.max(0, index - TURN_DAYS), index + TURN_DAYS + 1);
    const isConfirmed = index >= TURN_DAYS && index + TURN_DAYS < values.length;
    // 같은 가격이 이어지면 첫날만 센다.
    return isConfirmed && price === best(...around) && around.indexOf(price) === TURN_DAYS ? [{ index, price }] : [];
  });
}

/** 최근 20일 동안 하루에 움직인 폭의 평균. */
function averageRange(high, low, close) {
  const first = close.length - RANGE_DAYS;
  const ranges = close.slice(first).map((_, order) => {
    const [index, before] = [first + order, close[first + order - 1]];
    return Math.max(high[index], before) - Math.min(low[index], before);
  });
  return ranges.reduce((all, range) => all + range, 0) / RANGE_DAYS;
}

/** 낮은 가격부터, 묶음의 평균에서 width 안에 드는 가격을 차례로 묶는다. */
function cluster(prices, width) {
  const groups = [];
  for (const price of prices) {
    const last = groups.at(-1);
    if (last && price - last.price <= width) {
      last.price = (last.price * last.touches + price) / (last.touches + 1);
      last.touches += 1;
    } else groups.push({ price, touches: 1 });
  }
  return groups;
}
