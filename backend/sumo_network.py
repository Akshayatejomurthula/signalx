"""Build a local SUMO network from the bundled OpenStreetMap road extracts."""
import collections
import json
from pathlib import Path
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
NETWORK = ROOT / 'datasets' / 'vizag-sumo.net.xml'


def binary(name):
    found = shutil.which(name)
    if found:
        return found
    scripts = Path(sys.executable).parent
    for path in (scripts / (name + '.exe'), scripts / name,
                 scripts.parent / 'Lib/site-packages/sumo/bin' / (name + '.exe')):
        if path.is_file():
            return str(path)
    try:
        import sumolib
        candidate = sumolib.checkBinary(name)
        return shutil.which(candidate) or (candidate if Path(candidate).is_file() else None)
    except ImportError:
        return None


def build():
    converter = binary('netconvert')
    if not converter:
        raise RuntimeError('SUMO netconvert is unavailable. Install backend/requirements-sumo.txt.')
    public = ROOT / 'frontend/public'
    detail = json.loads((public / 'vizag-kommadi.geojson').read_text(encoding='utf-8'))['features']
    corridors = json.loads((public / 'vizag-corridors.geojson').read_text(encoding='utf-8'))['features']
    metadata = {str(f['properties'].get('osm_id')): f['properties'] for f in detail}
    root = ET.Element('osm', version='0.6', generator='SmartFlow')
    nodes, neighbors, ways, seen = {}, collections.defaultdict(set), [], set()
    corridor_ids = {str(f['properties'].get('osm_id')) for f in corridors}
    extra = [f for f in detail if str(f['properties'].get('osm_id')) not in corridor_ids]
    for feature in corridors + extra:
        props = feature['properties']
        tags = {**metadata.get(str(props.get('osm_id')), {}), **props}
        if feature['geometry']['type'] != 'LineString':
            continue
        if tags.get('highway') and tags['highway'] not in ('trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street'):
            continue
        coords = tuple(tuple(round(v, 7) for v in p[:2]) for p in feature['geometry']['coordinates'])
        if len(coords) < 2 or coords in seen or coords[::-1] in seen:
            continue
        seen.add(coords)
        ids = []
        for p in coords:
            if p not in nodes:
                nodes[p] = len(nodes) + 1
            ids.append(nodes[p])
        for a, b in zip(ids, ids[1:]):
            if a != b:
                neighbors[a].add(b)
                neighbors[b].add(a)
        ways.append((ids, tags))
    for (lon, lat), node in nodes.items():
        ET.SubElement(root, 'node', id=str(node), lon=str(lon), lat=str(lat))
    for i, (ids, tags) in enumerate(ways, 1):
        way = ET.SubElement(root, 'way', id=str(1000000 + i))
        for node in ids:
            ET.SubElement(way, 'nd', ref=str(node))
        for key, value in {'highway': tags.get('highway', 'primary'),
                           **{k: tags[k] for k in ('oneway', 'lanes', 'maxspeed', 'name') if k in tags}}.items():
            ET.SubElement(way, 'tag', k=key, v=str(value))
    osm = ROOT / 'datasets/vizag-sumo-input.osm'
    osm.parent.mkdir(exist_ok=True)
    ET.ElementTree(root).write(osm, encoding='utf-8', xml_declaration=True)
    # These are modeled signal sites at connected road junctions.
    signals = ','.join(str(n) for n, adjacent in neighbors.items() if len(adjacent) >= 3)
    args = [converter, '--osm-files', str(osm), '--output-file', str(NETWORK),
            '--junctions.join', 'true', '--lefthand', 'true', '--geometry.remove', 'true']
    if signals:
        args.extend(['--tls.set', signals])
    subprocess.run(args, check=True, capture_output=True, text=True)
    return NETWORK


if __name__ == '__main__':
    print(build())
