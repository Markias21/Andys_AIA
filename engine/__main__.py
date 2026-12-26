"""실행: python -m engine [--no-open]"""

import argparse
import logging
import webbrowser

from engine.cache import Cache
from engine.server import create_server
from engine.service import Service
from engine.settings import CACHE_PATH, HOST, PORT


def main() -> None:
    parser = argparse.ArgumentParser(prog="python -m engine")
    parser.add_argument("--no-open", action="store_true", help="브라우저를 열지 않는다")
    options = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s", datefmt="%H:%M:%S")

    server = create_server(Service(Cache(CACHE_PATH)), PORT)
    address = f"http://{HOST}:{PORT}"
    print(f"{address} 에서 열렸습니다. 끝내려면 Ctrl+C 를 누르세요.")
    if not options.no_open:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("끝냈습니다.")


if __name__ == "__main__":
    main()
