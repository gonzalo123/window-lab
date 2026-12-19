"""Start a fresh local session. Pairing codes go only to this terminal."""

import os
import secrets
import subprocess
import sys
from pathlib import Path


def main():
    if not sys.stdout.isatty():
        sys.exit("Run in an interactive terminal to protect pairing codes.")
    env = os.environ.copy()
    for key in ("AWS_REGION", "MODEL_ID"):
        if not env.get(key):
            sys.exit(f"Set {key} first.")
    for role in ("WEB", "DESKTOP"):
        code = secrets.token_urlsafe(24)
        env[f"{role}_SECRET"] = code
        print(f"{role.title()} pairing code  {code}", flush=True)
    root = Path(__file__).resolve().parent
    if "--compose" in sys.argv:
        cmd = ["docker", "compose", "-f", "compose.yaml"]
        if env.get("PROXY_CA_FILE"):
            cmd.extend(["-f", "compose.ca.yaml"])
        cmd.extend(["up", "--build"])
    else:
        root /= "backend"
        cmd = [
            "uv",
            "run",
            "--frozen",
            "uvicorn",
            "app.main:create",
            "--factory",
            "--host",
            "127.0.0.1",
            "--port",
            "8765",
            "--workers",
            "1",
            "--no-access-log",
            "--ws",
            "websockets-sansio",
            "--ws-max-size",
            "4000000",
        ]
    try:
        sys.exit(subprocess.call(cmd, cwd=root, env=env))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
