// 사용자에게 그대로 보여줘도 되는 오류
export class UserError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
