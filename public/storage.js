/** 이 브라우저에 남겨 두는 값: 최근 본 종목과 백테스트의 파는 조건. */

const RECENT_KEY = "aia.recent";
const RULES_KEY = "aia.rules";
const RECENT_LIMIT = 12;

// 보유 기간은 최대 6개월을 기본으로 한다. 손절과 익절 기준은 정해 두지 않는다.
const DEFAULT_RULES = { stop_loss: "", take_profit: "", max_days: "126" };

export const recentStocks = () => read(RECENT_KEY, []);

export function rememberStock({ symbol, name, market }) {
  const others = recentStocks().filter((stock) => stock.symbol !== symbol);
  write(RECENT_KEY, [{ symbol, name, market }, ...others].slice(0, RECENT_LIMIT));
}

export const savedRules = () => ({ ...DEFAULT_RULES, ...read(RULES_KEY, {}) });
export const saveRules = (rules) => write(RULES_KEY, rules);

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 저장하지 못해도 화면은 그대로 쓸 수 있다.
  }
}
