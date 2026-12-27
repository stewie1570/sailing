"""Browser smoke test. Requires Python Playwright and Chromium."""
import os
import shutil
import subprocess
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

CLIENT = Path(__file__).resolve().parents[1] / "client"


class GameHandler(SimpleHTTPRequestHandler):
    def __init__(self, request, address, server):
        super().__init__(request, address, server, directory=server.build)

    def log_message(self, *args):
        pass


with tempfile.TemporaryDirectory() as tmp, sync_playwright() as playwright:
    old, new = Path(tmp, "old"), Path(tmp, "new")
    for path, version in [(old, "v1.0.1"), (new, "v1.0.2")]:
        subprocess.run(["npx", "vite", "build", "--outDir", str(path)], cwd=CLIENT,
                       env={**os.environ, "GAME_VERSION": version}, check=True)

    # SimpleHTTPRequestHandler compares If-Modified-Since at one-second precision.
    # Fast CI builds can otherwise get a 304 for a different worker.
    os.utime(old / "sw.js", (1, 1))

    server = ThreadingHTTPServer(("127.0.0.1", 0), GameHandler)
    server.build = old
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = playwright.chromium.launch(executable_path=shutil.which("chromium"),
                                         args=["--enable-unsafe-swiftshader"])
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(error))
    page.set_default_timeout(30000)
    page.goto(f"http://127.0.0.1:{server.server_port}/")
    page.get_by_text("Ready for offline play").wait_for()
    page.wait_for_function("!!navigator.serviceWorker.controller")
    page.get_by_text("Download update").click()
    page.get_by_text("Up to date", exact=False).wait_for()

    # A stale response with HTTP 200 must fail integrity validation.
    server.build = new
    chart = new / "map/mapdata.json"
    original = chart.read_bytes()
    chart.write_bytes(b"{}")
    page.get_by_text("Download update").click()
    page.get_by_text("Update failed", exact=False).wait_for()
    assert len(page.evaluate("caches.keys()")) == 1
    print("Rejected corrupt release")
    context.set_offline(True)
    page.reload()
    page.get_by_text("Version v1.0.1").wait_for()
    page.get_by_text("Sail alone").click()
    page.locator(".hud-bottom").filter(has_not_text="Loading chart").wait_for(state="attached")
    page.locator("canvas").first.wait_for()
    assert not errors, errors
    print("Sailed offline after failed update")

    page.reload()
    context.set_offline(False)
    chart.write_bytes(original)
    page.get_by_text("Download update").click()
    page.get_by_text("Restart to update").wait_for()
    context.set_offline(True)
    page.get_by_text("Restart to update").click()
    page.get_by_text("Version v1.0.2").wait_for()
    page.reload()
    page.get_by_text("Version v1.0.2").wait_for()
    assert len(page.evaluate("caches.keys()")) == 1
    print("Activated new worker and reopened new version offline")
    browser.close()
    server.shutdown()
