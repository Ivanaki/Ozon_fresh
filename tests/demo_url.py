import json
import os
import sys
from pathlib import Path


ports_path = Path(__file__).resolve().parent.parent / 'shared' / 'demo-ports.json'
ports = json.loads(ports_path.read_text(encoding='utf-8'))
port = ports['windows' if sys.platform == 'win32' else 'default']
BASE = os.environ.get('DEMO_TEST_URL', f'http://127.0.0.1:{port}')
DESKTOP = BASE.rstrip('/') + '/?desktop=1'
