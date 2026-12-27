#!/usr/bin/env python3
"""Builds ../foh3d.html, one self-contained page, from the files in this folder.

  python build.py
"""
import base64
from pathlib import Path

here = Path(__file__).resolve().parent
b64 = lambda p: base64.b64encode((here / p).read_bytes()).decode()
text = lambda p: (here / p).read_text(encoding='utf-8')

page = text('page.html')
for name, value in {
    'GROTESK': b64('fonts/space-grotesk-latin-wght-normal.woff2'),
    'INTER': b64('fonts/inter-latin-wght-normal.woff2'),
    'LOGO': text('logo.svg').strip(),
    'MARK': 'data:image/svg+xml;base64,' + base64.b64encode(text('icon.svg').strip().encode()).decode(),
    'APP': text('app.js'),
}.items():
    assert page.count('@@%s@@' % name) == 1, name
    page = page.replace('@@%s@@' % name, value)
out = here.parent / 'foh3d.html'
out.write_bytes(page.encode('utf-8'))
print('Built', out, len(page) // 1024, 'KB')
