/** 금액을 부동소수점 없이 계산한다. 값은 units / 10^scale 이다. Andys_PIA 의 public/core/decimal.js 를 줄인 것이다. */

const PATTERN = /^-?\d+(\.\d+)?$/;

export class Dec {
  /** 직접 부르지 말고 dec() 를 쓴다. */
  constructor(units, scale) {
    this.units = units;
    this.scale = scale;
  }

  /** 비중과 차트처럼 정밀도가 필요 없는 곳에서만 쓴다. */
  toNumber() {
    return Number(this.units) / 10 ** this.scale;
  }
}

export function dec(value) {
  if (value instanceof Dec) return value;
  const text = String(value).trim();
  if (!PATTERN.test(text)) throw new TypeError(`십진수 형식이 아닙니다: ${text}`);
  const [whole, fraction = ""] = text.split(".");
  return new Dec(BigInt(whole + fraction), fraction.length);
}

export const ZERO = dec("0");

function align(a, b) {
  const [left, right] = [dec(a), dec(b)];
  const scale = Math.max(left.scale, right.scale);
  const shift = ({ units, scale: from }) => units * 10n ** BigInt(scale - from);
  return [shift(left), shift(right), scale];
}

export function add(a, b) {
  const [left, right, scale] = align(a, b);
  return new Dec(left + right, scale);
}

export function subtract(a, b) {
  const [left, right, scale] = align(a, b);
  return new Dec(left - right, scale);
}

export function multiply(a, b) {
  const [left, right] = [dec(a), dec(b)];
  return new Dec(left.units * right.units, left.scale + right.scale);
}

export function compare(a, b) {
  const [left, right] = align(a, b);
  return left < right ? -1 : left > right ? 1 : 0;
}

export const sum = (values) => values.reduce(add, ZERO);

/** 0 이상의 값을 양수로 나누어 소수점 아래 scale 자리까지만 남기고 버린다. */
export function divideDown(a, b, scale = 0) {
  const [left, right] = align(a, b);
  if (left < 0n || right <= 0n) throw new RangeError("0 이상의 값을 양수로만 나눌 수 있습니다.");
  return new Dec((left * 10n ** BigInt(scale)) / right, scale);
}
