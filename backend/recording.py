"""Explicit, bounded simulation recordings with random-access playback."""
from datetime import datetime, timezone
import json
from pathlib import Path
from uuid import uuid4, UUID
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent / 'recordings'
MAX_FRAMES = 300


class Recorder:
    def __init__(self):
        self.archive = None
        self.meta = None

    def start(self, seed, scenario):
        if self.archive: self.stop()
        ROOT.mkdir(exist_ok=True)
        ident = str(uuid4())
        self.archive = ZipFile(ROOT / (ident + '.zip'), 'w', ZIP_DEFLATED, compresslevel=1)
        self.meta = {'id': ident, 'seed': seed, 'scenario': scenario, 'frames': 0,
                     'created': datetime.now(timezone.utc).isoformat()}
        return self.meta

    def capture(self, snapshot):
        if not self.archive: return
        index = self.meta['frames']
        self.archive.writestr(f'frames/{index}.json', json.dumps(snapshot, separators=(',', ':')))
        self.meta['frames'] += 1
        if self.meta['frames'] >= MAX_FRAMES: self.stop()

    def stop(self):
        if not self.archive: return None
        self.archive.writestr('metadata.json', json.dumps(self.meta))
        self.archive.close()
        result = self.meta
        self.archive = self.meta = None
        return result

    def status(self):
        return self.meta if self.archive else None

    def sessions(self):
        if not ROOT.exists(): return []
        items = []
        for file in ROOT.glob('*.zip'):
            try:
                with ZipFile(file) as archive:
                    items.append(json.loads(archive.read('metadata.json')))
            except (OSError, KeyError, ValueError):
                continue
        return sorted(items, key=lambda item: item['created'], reverse=True)

    def frame(self, ident, index):
        ident = str(UUID(ident))
        with ZipFile(ROOT / (ident + '.zip')) as archive:
            return json.loads(archive.read(f'frames/{index}.json'))
