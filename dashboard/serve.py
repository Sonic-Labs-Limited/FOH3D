#!/usr/bin/env python3
"""FOH3D server. Needs only Python 3, no extra packages.

  python serve.py            then go to http://localhost:8074 on this computer
  python serve.py --open     the same, and opens it in Chrome for you
  python serve.py --lan      also let other devices on your network open it (e.g. on a Pi)

It serves foh3d.html with your settings from config.js, and fetches the G-code file from the printer,
which the printer will not let a web page read directly. It never sends commands.
"""
import argparse, os, re, shutil, subprocess, threading, urllib.error, urllib.parse, urllib.request, webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
PAGE, CONFIG = os.path.join(HERE, 'foh3d.html'), os.path.join(HERE, 'config.js')


def settings():
    try:
        with open(CONFIG, 'rb') as f:
            return f.read()
    except FileNotFoundError:
        return b''


found = re.search(rb'''^\s*host\s*:\s*['"]([^'"]+)''', settings(), re.M)
a = argparse.ArgumentParser()
a.add_argument('--printer', default=found.group(1).decode() if found else 'klipper.local', help='printer address (default: host in config.js)')
a.add_argument('--port', type=int, default=8074)
a.add_argument('--lan', action='store_true')
a.add_argument('--open', action='store_true')
A = a.parse_args()
OPEN = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # the printer is local, so skip any web proxy


class H(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split('?')[0]
        try:
            if path == '/ping':
                self.reply(200, 'text/plain', b'foh3d')
            elif path == '/config.js':
                self.reply(200, 'text/javascript; charset=utf-8', settings())
            elif path in ('/', '/foh3d.html'):
                with open(PAGE, 'rb') as f:
                    self.reply(200, 'text/html; charset=utf-8', f.read())
            elif path.startswith('/gcode/'):
                name = urllib.parse.unquote(path[7:])
                if not name.lower().endswith(('.gcode', '.g', '.gco')) or '..' in name.split('/') or '\\' in name:
                    return self.reply(404, 'text/plain', b'Not a G-code file')
                url = 'http://%s/server/files/gcodes/%s' % (A.printer, urllib.parse.quote(name))
                with OPEN.open(url, timeout=20) as r:
                    self.send_response(200)
                    self.send_header('Content-Type', 'application/octet-stream')
                    if r.headers.get('Content-Length'):
                        self.send_header('Content-Length', r.headers['Content-Length'])
                    self.send_header('Cache-Control', 'no-store')
                    self.end_headers()
                    shutil.copyfileobj(r, self.wfile)
            else:
                self.reply(404, 'text/plain', b'Not found')
        except (BrokenPipeError, ConnectionResetError):
            pass
        except (urllib.error.URLError, OSError) as e:
            print('Could not fetch', path, '-', e)
            try:
                self.reply(502, 'text/plain', b'Could not reach the printer')
            except OSError:
                pass

    def reply(self, code, kind, body):
        self.send_response(code)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *x):
        pass


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != 'nt'  # on Windows this would let two copies share the port


URL = 'http://localhost:%d/' % A.port


def show():
    for base in ('ProgramFiles', 'ProgramFiles(x86)', 'LocalAppData'):
        exe = os.path.join(os.environ.get(base, ''), 'Google', 'Chrome', 'Application', 'chrome.exe')
        if os.path.isfile(exe):
            subprocess.Popen([exe, '--new-window', URL])
            return
    webbrowser.open(URL)


def running():
    try:
        with OPEN.open(URL + 'ping', timeout=3) as r:
            return r.read() == b'foh3d'
    except OSError:
        return False


try:
    srv = Server(('0.0.0.0' if A.lan else '127.0.0.1', A.port), H)
except OSError as e:
    if running():
        print('The dashboard is already running at', URL)
        if A.open:
            show()
        raise SystemExit(0)
    raise SystemExit('Could not start on port %d: %s' % (A.port, e))
if not found:
    print('No config.js with a printer address, so using %s. Copy config.example.js to config.js to set yours.' % A.printer)
print('Printer: %s' % A.printer)
print('Dashboard: %s   Leave this window open. Close it to stop.' % URL, flush=True)
if A.open:
    threading.Timer(0.5, show).start()
try:
    srv.serve_forever()
except KeyboardInterrupt:
    pass
