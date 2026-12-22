"""Refresh small OSM road extracts around the simulated regional corridors.

Coordinates are approximate area anchors, not surveyed signal locations.
"""
import json
from pathlib import Path
import time
from urllib.request import Request, urlopen
import xml.etree.ElementTree as ET

AREAS = {
    'Kommadi': (83.35582, 17.8249), 'Madhurawada': (83.351, 17.802),
    'PM Palem': (83.347, 17.813), 'Yendada': (83.344, 17.778),
    'Rushikonda': (83.385, 17.783), 'MVP Colony': (83.327, 17.737),
    'Seethammadhara': (83.294, 17.751), 'NAD Junction': (83.218, 17.752),
    'Gajuwaka': (83.214, 17.694), 'Dwaraka Nagar': (83.302, 17.724),
}
OUTPUT = Path(__file__).resolve().parents[2] / 'frontend/public/vizag-corridors.geojson'


def main():
    features = []
    for name, (lon, lat) in AREAS.items():
        radius = .009 if name in ('Yendada', 'Seethammadhara', 'Gajuwaka') else .004
        bbox = f'{lon-radius:.6f},{lat-radius:.6f},{lon+radius:.6f},{lat+radius:.6f}'
        req = Request('https://api.openstreetmap.org/api/0.6/map?bbox=' + bbox,
                      headers={'User-Agent': 'SmartFlowLocal/1.0 (local simulation project)'})
        with urlopen(req, timeout=45) as response:
            root = ET.fromstring(response.read())
        nodes = {n.attrib['id']: [float(n.attrib['lon']), float(n.attrib['lat'])] for n in root.findall('node')}
        count = 0
        for way in root.findall('way'):
            tags = {t.attrib['k']: t.attrib['v'] for t in way.findall('tag')}
            if tags.get('highway') not in ('motorway', 'trunk', 'primary', 'secondary', 'tertiary'):
                continue
            coords = [nodes[n.attrib['ref']] for n in way.findall('nd') if n.attrib['ref'] in nodes]
            if len(coords) < 2:
                continue
            # Keep only contiguous segments inside this area's extract bounds.
            runs, run = [], []
            for coord in coords:
                if abs(coord[0]-lon) <= radius and abs(coord[1]-lat) <= radius:
                    run.append(coord)
                else:
                    if len(run) >= 2:
                        runs.append(run)
                    run = []
            if len(run) >= 2:
                runs.append(run)
            for segment in runs:
                features.append({'type': 'Feature', 'geometry': {'type': 'LineString', 'coordinates': segment},
                             'properties': {'area': name, 'osm_id': way.attrib['id'],
                                            'road': tags.get('name', tags['highway'])}})
                count += 1
        print(name, count, flush=True)
        time.sleep(1)
    OUTPUT.write_text(json.dumps({'type': 'FeatureCollection', 'features': features}, separators=(',', ':')), encoding='utf-8')


if __name__ == '__main__':
    main()
