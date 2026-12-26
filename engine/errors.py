"""화면에 그대로 보여줄 수 있는 오류."""


class UserError(Exception):
    """메시지를 사용자에게 보여준다. status 는 HTTP 상태 코드다."""

    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status
