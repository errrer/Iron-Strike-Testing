"""The ENTER VR button must appear when the browser has WebXR and must surface errors. Usage: python3 tests/vr-button-test.py"""
import http.server, socketserver, threading, os, sys
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); os.chdir(ROOT)
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
socketserver.ThreadingTCPServer.allow_reuse_address = True
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), Q); port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
stub = open('tests/three-stub.js').read()
INIT = "window.__reqs = 0; Object.defineProperty(navigator, 'xr', { value: { isSessionSupported: async () => true, requestSession: async (m, o) => { window.__reqs++; window.__last = JSON.stringify([m, o]); throw new Error('denied for test'); } } });"
ok = True
def check(n, c, i=''):
    global ok; ok &= bool(c); print(('ok   ' if c else 'FAIL ') + n, '' if c else i)
with sync_playwright() as p:
    b = p.chromium.launch(args=['--no-sandbox']); pg = b.new_page(); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.add_init_script(INIT); pg.route('**/cdn.jsdelivr.net/npm/three@**', lambda r: r.fulfill(body=stub, content_type='application/javascript'))
    pg.goto(f'http://127.0.0.1:{port}/index.html'); pg.wait_for_timeout(1200)
    check('landing VR button visible', pg.is_visible('#lVR'))
    check('floating VR button visible', pg.is_visible('#vrFloat'))
    pg.click('#vrFloat'); pg.wait_for_timeout(400)
    check('click asks the browser for an immersive-vr session', pg.evaluate('window.__reqs') >= 1 and 'immersive-vr' in pg.evaluate('window.__last'))
    check('failure is shown to the player', 'Could not start VR' in pg.inner_text('#toast'), pg.inner_text('#toast'))
    pg.click('#lVR'); pg.wait_for_timeout(300); check('landing button also requests a session', pg.evaluate('window.__reqs') >= 3)
    check('no page errors', not errs, errs[:3])
    print('PASS' if ok else 'FAIL'); sys.exit(0 if ok else 1)
