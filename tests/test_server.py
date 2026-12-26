import http.client
import json
import threading
import unittest

from engine.backtest import ExitRules
from engine.errors import UserError
from engine.server import create_server, parse_rules


class FakeService:
    def search(self, query):
        return [query]

    def chart(self, symbol):
        raise UserError("없는 종목", 404)

    def profile(self, symbol):
        raise RuntimeError("비밀이 담긴 내부 오류")


class ServerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = create_server(FakeService(), 0)
        cls.port = cls.server.server_address[1]
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def get(self, path, host=None):
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        connection.request("GET", path, headers={"Host": host or f"127.0.0.1:{self.port}"})
        response = connection.getresponse()
        body = response.read()
        connection.close()
        return response.status, body

    def test_answers_and_errors(self):
        self.assertEqual(self.get("/api/search?q=%EC%82%BC")[1], '["삼"]'.encode())
        status, body = self.get("/api/chart?symbol=A")
        self.assertEqual((status, json.loads(body)), (404, {"error": "없는 종목"}))
        self.assertEqual(self.get("/api/none")[0], 404)

    def test_internal_errors_are_not_exposed(self):
        with self.assertLogs("engine.server"):
            status, body = self.get("/api/profile?symbol=A")
        self.assertEqual(status, 500)
        self.assertNotIn("비밀", body.decode())

    def test_other_hosts_are_refused(self):
        self.assertEqual(self.get("/api/search?q=a", host="evil.example")[0], 403)

    def test_files_outside_public_are_not_served(self):
        self.assertEqual(self.get("/index.html")[0], 200)
        for path in ("/../CLAUDE.md", "/%2e%2e/CLAUDE.md", "/..%5cCLAUDE.md", "/C:/Windows/win.ini", "/views"):
            self.assertEqual(self.get(path)[0], 404, path)


class RulesTest(unittest.TestCase):
    def test_empty_means_unused(self):
        self.assertEqual(parse_rules({"stop_loss": ""}), ExitRules())
        self.assertEqual(parse_rules({"stop_loss": "7", "max_days": "126"}), ExitRules(0.07, None, 126))

    def test_wrong_values(self):
        for query in ({"stop_loss": "-1"}, {"stop_loss": "101"}, {"take_profit": "abc"}, {"max_days": "nan"}):
            with self.assertRaises(UserError):
                parse_rules(query)


if __name__ == "__main__":
    unittest.main()
