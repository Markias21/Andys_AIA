/** 보유 종목을 팔 때인지 판단한다. 화면과 알림 함수(aia-notify)가 함께 쓴다. */

import { multiply } from "./decimal.js";

// engine/backtest.py 의 DEFAULT_RULES 와 같다. 비율은 %, 빈 칸은 쓰지 않는다는 뜻이다.
export const DEFAULT_RULES = { stop_loss: "15", take_profit: "", max_days: "63" };

export const REASONS = { stop_loss: "손절 기준에 닿았습니다", max_days: "최대 보유 기간이 되었습니다" };

/**
 * 백테스트처럼 확정된 종가로 판단한다. 수익률은 PIA 의 매입 금액이 원화라서 환율 변동까지 들어간다.
 * @param {object} stock buildPortfolio 가 만든 종목
 * @param {{dates: string[], close: number[]} | null} detail 일봉
 * @param {import("./decimal.js").Dec | undefined} rate 종목의 통화 1단위당 원화
 * @returns {{profit: number | null, heldDays: number | null, date: string | null, reasons: (keyof REASONS)[]}} 모르는 값은 null
 */
export function signalOf(stock, detail, rate) {
  const isPriced = detail !== null && rate !== undefined && stock.cost !== null;
  const profit = isPriced ? (detail.close.at(-1) * multiply(stock.quantity, rate).toNumber()) / stock.cost.toNumber() - 1 : null;
  // 산 날을 첫날로 센다.
  const heldDays = detail !== null && stock.startedOn !== null ? detail.dates.filter((date) => date >= stock.startedOn).length : null;
  return {
    profit,
    heldDays,
    date: detail?.dates.at(-1) ?? null,
    reasons: [
      profit !== null && profit <= -Number(DEFAULT_RULES.stop_loss) / 100 && "stop_loss",
      heldDays !== null && heldDays >= Number(DEFAULT_RULES.max_days) && "max_days",
    ].filter(Boolean),
  };
}
