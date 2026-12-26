/** 이유를 화면에 그대로 보여줘도 되는 오류. */
export class ApiError extends Error {
  /** @param {number} status HTTP 상태. 서버에 닿지 못했으면 0 */
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}
