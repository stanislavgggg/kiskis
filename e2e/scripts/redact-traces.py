#!/usr/bin/env python3
"""Вычищает cookie/JWT сессий из trace.zip и HTML-отчёта Playwright перед загрузкой артефактов."""
import re, sys, zipfile, pathlib, os

HDR = re.compile(r'("name"\s*:\s*"(?:cookie|set-cookie|authorization)"\s*,\s*"value"\s*:\s*")(?:[^"\\]|\\.)*(")', re.I)
TOK = re.compile(r'((?:__Secure-)?authjs\.session-token(?:\.\d+)?=)[^;"\\\s]+')
CK = re.compile(r'("name"\s*:\s*"(?:__Secure-)?authjs\.session-token(?:\.\d+)?"\s*,\s*"value"\s*:\s*")(?:[^"\\]|\\.)*(")')
JWE = re.compile(r'eyJ[A-Za-z0-9_-]{10,}\.?[A-Za-z0-9_.-]{20,}')

def clean(b: bytes) -> bytes:
    s = b.decode('utf-8', 'ignore')
    s = HDR.sub(r'\1[REDACTED]\2', s)
    s = CK.sub(r'\1[REDACTED]\2', s)
    s = TOK.sub(r'\1[REDACTED]', s)
    s = JWE.sub('[REDACTED-JWT]', s)
    return s.encode()

TEXT = ('.trace', '.network', '.json', '.md', '.txt')
n = 0
for root in sys.argv[1:]:
    for p in pathlib.Path(root).rglob('*.zip'):
        tmp = p.with_suffix('.tmp')
        with zipfile.ZipFile(p) as zi, zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as zo:
            for it in zi.infolist():
                d = zi.read(it.filename)
                if it.filename.endswith(TEXT):
                    d = clean(d)
                zo.writestr(it, d)
        os.replace(tmp, p)
        n += 1
    for p in pathlib.Path(root).rglob('error-context.md'):
        p.write_bytes(clean(p.read_bytes()))
print(f'redacted {n} zip archives')

# Финальная проверка: любые следы сессионных токенов в загружаемых файлах → ненулевой exit.
LEAK = re.compile(r'authjs\.session-token=(?!\[REDACTED\])|eyJ[A-Za-z0-9_-]{10,}\.')
leaks = []
for root in sys.argv[1:]:
    for p in pathlib.Path(root).rglob('*'):
        if not p.is_file():
            continue
        if p.suffix == '.zip':
            with zipfile.ZipFile(p) as z:
                for name in z.namelist():
                    if LEAK.search(z.read(name).decode('utf-8', 'ignore')):
                        leaks.append(f'{p}:{name}')
        elif p.suffix in ('.md', '.xml', '.html', '.json') and LEAK.search(p.read_text('utf-8', 'ignore')):
            leaks.append(str(p))
if leaks:
    print('LEAK: session token left in', *leaks, sep='\n  ')
    sys.exit(1)
print('leak scan clean')
