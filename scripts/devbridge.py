#!/usr/bin/env python3
"""Runs JavaScript inside ikeTerm Dev's main webview and prints the answer: `scripts/devbridge.py 'return document.title'`.
Needs a running ikeTerm Dev (`npm run build:dev`); it reads the port and token from ~/.iketerm-dev/bridge.json."""
import json, os, socket, sys

info = json.load(open(os.path.expanduser("~/.iketerm-dev/bridge.json")))
s = socket.create_connection(("127.0.0.1", info["port"]), timeout=30)
s.sendall((json.dumps({"token": info["token"], "js": sys.argv[1]}) + "\n").encode())
reply = json.loads(s.makefile().readline())
print(reply["value"])
sys.exit(0 if reply["ok"] else 1)
