"""Browser smoke test. Requires Python Playwright and Chromium."""
import os
import re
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
    # Reproduce a branch deployment. The old client has the repeated .1
    # label. The new build sees no Git metadata, counter or CI version.
    old, new = Path(tmp, "old"), Path(tmp, "new")
    clean = Path(tmp, "client")
    shutil.copytree(CLIENT, clean, ignore=shutil.ignore_patterns("node_modules", "dist", "*.local"))
    (clean / "node_modules").symlink_to(CLIENT / "node_modules", target_is_directory=True)
    for path, source, version in [(old, CLIENT, "v1.0.0.1"), (new, clean, "")]:
        subprocess.run(["node", "node_modules/vite/bin/vite.js", "build", "--outDir", str(path)],
                       cwd=source, env={**os.environ, "GAME_VERSION": version}, check=True)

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

    solo = page.get_by_role("tab", name="Single player")
    multi = page.get_by_role("tab", name="Multiplayer")
    assert solo.get_attribute("aria-selected") == "true"
    assert page.get_by_text("Host a room").is_hidden()
    page.get_by_label("Your name").fill("Morgan")
    page.get_by_role("radio", name="Motorboat").click()
    page.get_by_role("button", name="Learn to Sail").click()
    page.get_by_role("button", name="Menu", exact=True).click()
    solo.press("ArrowRight")
    assert multi.evaluate("tab => tab === document.activeElement")
    assert page.get_by_text("Sail alone", exact=True).is_hidden()
    page.get_by_label("Room code").fill("ABCD")
    multi.press("ArrowLeft")
    assert page.get_by_label("Room code").is_hidden()
    assert page.get_by_label("Your name").input_value() == "Morgan"
    assert page.get_by_role("radio", name="Motorboat").get_attribute("aria-checked") == "true"
    multi.click()
    assert page.get_by_label("Room code").input_value() == "ABCD"

    # This server serves static files only. SignalR negotiation fails even
    # though the browser reports that the network is available.
    page.get_by_text("Host a room").click()
    page.get_by_text("Couldn’t reach the multiplayer server", exact=False).wait_for()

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
    page.get_by_text("Version v1.0.0.1", exact=True).wait_for()
    multi.click()
    page.get_by_text("Host a room").click()
    page.get_by_role("alert").filter(has_text="You’re offline").wait_for()
    page.reload()
    multi.click()
    page.get_by_label("Room code").fill("ABCD")
    page.get_by_role("button", name="Join", exact=True).click()
    page.get_by_role("alert").filter(has_text="You’re offline").wait_for()
    page.get_by_text("Download update").click()
    page.get_by_text("Reconnect to check for updates", exact=False).wait_for()
    solo.click()
    assert page.get_by_role("alert").count() == 0
    # Verify actual decoded playback from the offline cache without needing speakers.
    page.evaluate("""() => {
        window.soundLoops = 0
        const start = AudioBufferSourceNode.prototype.start
        AudioBufferSourceNode.prototype.start = function (...args) {
            if (this.loop && this.buffer?.length) window.soundLoops++
            return start.apply(this, args)
        }
    }""")
    page.get_by_text("Sail alone", exact=True).click()
    page.locator(".hud-bottom").filter(has_not_text="Loading chart").wait_for(state="attached")
    page.locator("canvas").first.wait_for()
    page.wait_for_function("window.soundLoops > 0")
    page.get_by_role("button", name="Menu", exact=True).click()
    page.get_by_role("menuitem", name="Sound").click()
    page.get_by_role("slider", name="Water").fill("35")
    page.get_by_label("Mute all sounds").check()
    page.get_by_role("button", name="Done").click()
    assert not errors, errors
    print("Sailed offline after failed update")

    page.reload()
    context.set_offline(False)
    chart.write_bytes(original)
    page.get_by_text("Download update").click()
    page.get_by_text("Restart to update").wait_for()
    context.set_offline(True)
    page.get_by_text("Restart to update").click()
    label = page.get_by_text(re.compile(r"^Version v1\.0\.0\.\d+$"))
    page.get_by_text("Version v1.0.0.1", exact=True).wait_for(state="hidden")
    installed = label.inner_text()
    assert int(installed.split(".")[-1]) > 1, installed
    page.reload()
    page.get_by_text(installed, exact=True).wait_for()
    assert len(page.evaluate("caches.keys()")) == 1
    print("Activated new worker and reopened offline with", installed)
    # A missing asset must not leave a rejected map promise cached forever.
    page.evaluate("""async () => {
        const cache = await caches.open((await caches.keys())[0])
        await cache.delete('/map/heightmap.png')
    }""")
    page.get_by_text("Sail alone", exact=True).click()
    page.get_by_text("Couldn’t load the lake", exact=False).wait_for()
    context.set_offline(False)
    page.get_by_text("Sail alone", exact=True).click()
    page.locator(".hud-bottom").filter(has_not_text="Loading chart").wait_for(state="attached")
    page.get_by_role("button", name="Menu", exact=True).click()
    page.get_by_role("menuitem", name="Sound").click()
    assert page.get_by_label("Mute all sounds").is_checked()
    assert page.get_by_role("slider", name="Water").input_value() == "35"
    assert page.evaluate("async () => !!(await caches.match('/map/heightmap.png'))")
    assert not errors, errors
    print("Recovered a missing map asset after reconnecting")
    browser.close()
    server.shutdown()
