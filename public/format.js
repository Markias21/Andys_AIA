/** 숫자와 날짜 표기. 값을 모르면(null) 0 대신 '-' 를 쓴다. */

const NONE = "-";
const TRILLION = 1e12;
const HUNDRED_MILLION = 1e8;

const decimals = (digits) => new Intl.NumberFormat("ko-KR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const whole = decimals(0);
const one = decimals(1);
const two = decimals(2);

export function price(value, currency) {
  if (value === null) return NONE;
  return currency === "KRW" ? `${whole.format(value)}원` : `$${two.format(value)}`;
}

/** 십진수(Dec)로 계산한 원화 금액. 원 단위로 버린다. */
export const won = (value) => (value === null ? NONE : `${whole.format(value.units / 10n ** BigInt(value.scale))}원`);

/** 자산의 일부를 원 단위 정수로 내림해 계산한다. "10,000,000", 21 → 2,100,000원 */
export function shareOf(won, weightPercent) {
  const digits = won.replaceAll(",", "").trim();
  if (!/^\d+$/.test(digits)) return null;
  return `${whole.format((BigInt(digits) * BigInt(weightPercent)) / 100n)}원`;
}

/** 축처럼 좁은 곳에 쓰는 가격. 통화 표시를 뺀다. */
export function axisPrice(value, currency) {
  return currency === "KRW" || value >= 1000 ? whole.format(value) : two.format(value);
}

/** 1,196조 원, 4,788억 달러 */
export function amount(value, currency) {
  if (value === null) return NONE;
  const unit = currency === "KRW" ? "원" : currency === "USD" ? "달러" : currency;
  return `${shortAmount(value)} ${unit}`;
}

export function shortAmount(value) {
  if (value === null) return NONE;
  const size = Math.abs(value);
  if (size >= TRILLION) return `${(size >= 100 * TRILLION ? whole : one).format(value / TRILLION)}조`;
  if (size >= HUNDRED_MILLION) return `${whole.format(value / HUNDRED_MILLION)}억`;
  return whole.format(value);
}

export const count = (value) => (value === null ? NONE : whole.format(value));
export const number = (value) => (value === null ? NONE : two.format(value));
export const times = (value) => (value === null ? NONE : `${two.format(value)}배`);

/** 0.123 → 12.3% */
export const percent = (ratio) => (ratio === null ? NONE : `${one.format(ratio * 100)}%`);

/** 오르고 내린 정도. 0.123 → +12.3% */
export function change(ratio) {
  return ratio === null ? NONE : `${signed(ratio * 100, one)}%`;
}

/** 시장 지표의 값. 자릿수가 큰 값은 소수를 뺀다. */
export function measure(value, unit) {
  const text = (Math.abs(value) >= 10000 ? whole : two).format(value);
  return unit === "달러" ? `$${text}` : `${text}${unit}`;
}

/** 금리와 물가처럼 비율인 값의 차이. 단위(%p)는 붙이지 않는다. */
export const pointChange = (value) => (value === null ? NONE : signed(value, two));

/** 반올림해 0 이 되는 값에는 부호를 붙이지 않는다. */
function signed(value, format) {
  const text = format.format(value);
  if (/^-?[0.]+$/.test(text)) return text.replace("-", "");
  return value > 0 ? `+${text}` : text;
}

/** 부호가 붙은 글자의 색. 화면에 보이는 값과 색이 어긋나지 않도록 글자로 정한다. */
export const direction = (text) => (text.startsWith("+") ? "up" : /^-\d/.test(text) ? "down" : "");

/** 같은 날이면 한 번만 적는다. 26.10.06~12.23 */
export function dateRange(from, to) {
  const short = (day) => day.slice(2).replaceAll("-", ".");
  if (from === to) return short(to);
  return `${short(from)}~${from.slice(0, 4) === to.slice(0, 4) ? short(to).slice(3) : short(to)}`;
}
