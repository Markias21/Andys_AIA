/**
 * 지지선과 저항선. 최근 1년에 주가가 여러 번 방향을 바꾼 가격대를 찾는다.
 *
 * 어떤 날의 고가(저가)가 앞뒤 며칠 중 가장 높으면(낮으면) 방향을 바꾼 날로 본다. 뒤의 며칠이 지나야
 * 알 수 있으므로 가장 최근의 며칠은 들어가지 않는다. 가까운 가격끼리 묶어 두 번 이상 나온 것만 쓴다.
 */

const LOOKBACK_DAYS = 252;
const TURN_DAYS = 5;
const RANGE_DAYS = 20;
const MIN_TOUCHES = 2;
const LINES_PER_SIDE = 2;

/**
 * @param {{high: number[], low: number[], close: number[]}} chart 날짜순 일봉
 * @returns {{price: number, touches: number, isSupport: boolean}[]} 지금 가격에서 가까운 것을 위아래로 두 개까지, 높은 가격부터
 */
export function supportLines(chart) {
  const [high, low, close] = [chart.high, chart.low, chart.close].map((values) => values.slice(-LOOKBACK_DAYS));
  if (close.length <= RANGE_DAYS) return [];
  const now = close.at(-1);
  const turns = [...turningPoints(high, Math.max), ...turningPoints(low, Math.min)].sort((a, b) => a - b);
  // 많이 출렁이는 종목은 넓게 묶는다.
  const lines = cluster(turns, averageRange(high, low, close))
    .filter(({ touches }) => touches >= MIN_TOUCHES)
    .map((line) => ({ ...line, isSupport: line.price < now }));
  const above = lines.filter(({ isSupport }) => !isSupport).slice(0, LINES_PER_SIDE);
  const below = lines.filter(({ isSupport }) => isSupport).slice(-LINES_PER_SIDE);
  return [...below, ...above].reverse();
}

function turningPoints(values, best) {
  return values.filter((value, index) => {
    const around = values.slice(Math.max(0, index - TURN_DAYS), index + TURN_DAYS + 1);
    const isConfirmed = index >= TURN_DAYS && index + TURN_DAYS < values.length;
    // 같은 가격이 이어지면 첫날만 센다.
    return isConfirmed && value === best(...around) && around.indexOf(value) === TURN_DAYS;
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
