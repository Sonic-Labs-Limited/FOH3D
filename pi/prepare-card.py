#!/usr/bin/env python3
"""Sets up a Raspberry Pi SD card so the Pi installs FOH3D by itself the first time it starts.

  1. Use Raspberry Pi Imager to write "Raspberry Pi OS Lite (64-bit)" to the card, without any custom settings.
  2. python prepare-card.py D:      where D: is the card's small "bootfs" drive (on a Mac, /Volumes/bootfs)

It asks for a login password for the Pi, and for your Wi-Fi details unless tent-sensor/firmware/include/secrets.h has them.
The Pi password is scrambled before it goes on the card. The Wi-Fi password is not, so look after the card.
Needs openssl, which comes with Git for Windows.
"""
import argparse, getpass, json, os, re, shutil, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)
SECRETS = os.path.join(REPO, 'tent-sensor', 'firmware', 'include', 'secrets.h')

INSTALL_SERVICE = '''[Unit]
Description=Install the FOH3D screen
After=network.target cloud-init.target
ConditionPathExists=!/var/lib/foh3d-installed

[Service]
Type=exec
ExecStart=/bin/bash /boot/firmware/foh3d/first-boot.sh

[Install]
WantedBy=multi-user.target
'''


def find_openssl():
    for p in (shutil.which('openssl'), r'C:\Program Files\Git\usr\bin\openssl.exe', r'C:\Program Files\Git\mingw64\bin\openssl.exe'):
        if p and os.path.isfile(p):
            return p
    sys.exit('openssl was not found. Installing Git for Windows adds it.')


def scramble(password):
    r = subprocess.run([find_openssl(), 'passwd', '-6', '-stdin'], input=password + '\n', capture_output=True, text=True, encoding='utf-8')
    if r.returncode or not r.stdout.startswith('$6$'):
        sys.exit('openssl could not scramble the password.')
    return r.stdout.strip()


def wifi_from_secrets():
    """The tent sensor's Wi-Fi name and password, or None if they are not filled in."""
    try:
        with open(SECRETS, encoding='utf-8') as f:
            text = f.read()
        found = [re.search(r'^\s*#define\s+' + n + r'\s+("(?:[^"\\]|\\.)*")', text, re.M) for n in ('WIFI_NAME', 'WIFI_PASSWORD')]
        name, password = (json.loads(m.group(1)) for m in found)
        return (name, password) if name and len(password) >= 8 else None
    except (OSError, AttributeError, ValueError):
        return None


def ask_password(what):
    while True:
        p = getpass.getpass(what + ' (nothing shows as you type): ')
        if len(p) < 8:
            print('Use at least 8 characters.')
        elif getpass.getpass('Again: ') != p:
            print('Those did not match.')
        else:
            return p


def settings(login_hash, wifi):
    user_data = {
        'hostname': 'foh3d', 'manage_etc_hosts': True, 'timezone': 'Europe/London', 'locale': 'en_GB.UTF-8',
        'keyboard': {'model': 'pc105', 'layout': 'gb'},
        'users': [{'name': 'foh3d', 'gecos': 'FOH3D', 'shell': '/bin/bash', 'lock_passwd': False, 'passwd': login_hash,
                   'groups': ['adm', 'dialout', 'audio', 'users', 'sudo', 'video', 'plugdev', 'input', 'netdev', 'render']}],
        'ssh_pwauth': True,
        'write_files': [{'path': '/etc/systemd/system/foh3d-install.service', 'permissions': '0644', 'content': INSTALL_SERVICE}],
        'runcmd': [['systemctl', 'enable', '--now', 'ssh'], ['systemctl', 'daemon-reload'],
                   ['systemctl', 'enable', 'foh3d-install.service'], ['systemctl', 'start', '--no-block', 'foh3d-install.service']]}
    network = {'version': 2, 'ethernets': {'eth0': {'dhcp4': True, 'optional': True}}}
    if wifi:
        network['wifis'] = {'wlan0': {'dhcp4': True, 'optional': True, 'regulatory-domain': 'GB',
                                      'access-points': {wifi[0]: {'password': wifi[1]}}}}
    # JSON is also valid YAML, and copes with any character in a Wi-Fi name or password
    return {'user-data': '#cloud-config\n' + json.dumps(user_data, indent=1) + '\n',
            'network-config': json.dumps({'network': network}, indent=1, ensure_ascii=False) + '\n',
            'meta-data': 'dsmode: local\ninstance-id: foh3d-screen-1\n',
            'ssh': ''}


def write_card(card, files):
    for name, text in files.items():
        with open(os.path.join(card, name), 'w', encoding='utf-8', newline='\n') as f:
            f.write(text)
    out = os.path.join(card, 'foh3d')
    shutil.rmtree(out, ignore_errors=True)
    for src, dst in (('dashboard/foh3d.html',) * 2, ('dashboard/serve.py',) * 2, ('dashboard/config.js',) * 2,
                     ('pi/setup.sh',) * 2, ('pi/first-boot.sh', 'first-boot.sh')):
        dst = os.path.join(out, dst)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        with open(os.path.join(REPO, src), 'rb') as a, open(dst, 'wb') as b:
            b.write(a.read().replace(b'\r\n', b'\n'))  # Windows line endings would stop the scripts on the Pi


def main():
    a = argparse.ArgumentParser(description='Sets up a Raspberry Pi SD card so the Pi installs FOH3D by itself.')
    a.add_argument('card', help='the card\'s "bootfs" drive, such as D:')
    a.add_argument('--no-wifi', action='store_true', help='use a network cable only')
    A = a.parse_args()
    card = A.card + os.sep if re.fullmatch(r'[A-Za-z]:', A.card) else A.card
    if not all(os.path.isfile(os.path.join(card, f)) for f in ('cmdline.txt', 'config.txt', 'user-data')):
        sys.exit('%s is not a card with a current Raspberry Pi OS on it.' % A.card)
    if not os.path.isfile(os.path.join(REPO, 'dashboard', 'config.js')):
        sys.exit("Copy dashboard/config.example.js to dashboard/config.js and set your printer's address first.")
    find_openssl()
    wifi = None
    if not A.no_wifi:
        wifi = wifi_from_secrets()
        if wifi:
            print("Using the tent sensor's Wi-Fi: " + wifi[0])
        else:
            wifi = (input('Wi-Fi name: ').strip(), ask_password('Wi-Fi password'))
    write_card(card, settings(scramble(ask_password('New login password for the Pi')), wifi))
    print('Done. Eject the card, put it in the Pi and switch it on. To log in later:  ssh foh3d@foh3d.local')


if __name__ == '__main__':
    main()
