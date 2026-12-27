# Sends the firmware over Wi-Fi, using the update password from include/secrets.h.
# The command is not printed, so the password stays out of the build output.
import os
import re
import subprocess

Import("env")


def upload(source, target, env):
    with open(os.path.join(env.subst("$PROJECT_INCLUDE_DIR"), "secrets.h"), encoding="utf-8") as f:
        found = re.search(r'^\s*#define\s+UPDATE_PASSWORD\s+"((?:[^"\\]|\\.)*)"', f.read(), re.M)
    if not found:
        print("UPDATE_PASSWORD is missing from include/secrets.h")
        return 1
    password = re.sub(r"\\(.)", r"\1", found.group(1))
    core = env.PioPlatform().get_package_dir("framework-arduinoespressif32")
    return subprocess.call([
        env.subst("$PYTHONEXE"), os.path.join(core, "tools", "espota.py"),
        "--progress", "-i", env.subst("$UPLOAD_PORT"), "--auth", password, "-f", str(source[0]),
    ])


env.Replace(UPLOADCMD=upload)
