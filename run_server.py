#!/usr/bin/env python3
"""Serve CladoVision locally on port 8000."""

from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
import os


ROOT = Path(__file__).resolve().parent
PORT = 8000

os.chdir(ROOT)

server = ThreadingHTTPServer(
    ("127.0.0.1", PORT),
    SimpleHTTPRequestHandler,
)

print(f"CladoVision is running at http://localhost:{PORT}")
print("Press Ctrl+C to stop.")

try:
    server.serve_forever()
except KeyboardInterrupt:
    print("\nServer stopped.")
finally:
    server.server_close()
