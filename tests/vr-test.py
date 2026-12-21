"""VR logic with a simulated headset + the REAL three.js (needs `npm i three@0.160.0 three-mesh-bvh@0.7.0 three-bvh-csg@0.0.6` in $THREE_DIR, default /tmp/t3).
Usage: python3 tests/vr-test.py"""
import http.server, socketserver, threading, os, json, sys, mimetypes
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); os.chdir(ROOT)
NM = os.path.join(os.environ.get('THREE_DIR', '/tmp/t3'), 'node_modules')
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
socketserver.ThreadingTCPServer.allow_reuse_address = True
srv = socketserver.ThreadingTCPServer(('127.0.0.1', 0), Q); port = srv.server_address[1]
threading.Thread(target=srv.serve_forever, daemon=True).start()
def route(r):
    u = r.request.url
    for pre, root in (('three-mesh-bvh@0.7.0/', 'three-mesh-bvh'), ('three-bvh-csg@0.0.6/', 'three-bvh-csg'), ('three@0.160.0/', 'three')):
        if pre in u:
            f = os.path.join(NM, root, u.split(pre, 1)[1].split('?')[0])
            if os.path.exists(f): return r.fulfill(body=open(f, 'rb').read(), content_type='application/javascript')
    r.continue_()
errs = []; ok = True
def check(n, c, i=''):
    global ok; ok &= bool(c); print(('ok   ' if c else 'FAIL ') + n, i if not c else '')
JS = open('tests/vr-sim.js').read()
with sync_playwright() as p:
    b = p.chromium.launch(args=['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader']); pg = b.new_page(viewport={'width': 800, 'height': 500})
    pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.route('**/cdn.jsdelivr.net/npm/**', route)
    pg.goto(f'http://127.0.0.1:{port}/index.html'); pg.wait_for_timeout(2500)
    res = pg.evaluate(JS)
    for k, v in res['checks']: check(k, v[0], v[1])
    print('LOG', json.dumps(res.get('log'))[:600])
    check('no page errors', not errs, errs[:3])
    print('PASS' if ok else 'FAIL'); sys.exit(0 if ok else 1)
