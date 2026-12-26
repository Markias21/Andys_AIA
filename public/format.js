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
  if (ratio === null) return NONE;
  const text = percent(ratio);
  return ratio > 0 ? `+${text}` : text;
}

export const direction = (value) => (value > 0 ? "up" : value < 0 ? "down" : "");
