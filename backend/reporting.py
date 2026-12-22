"""Small, dependency-free printable PDF report from recorded simulation metrics."""
import textwrap


def report_lines(sim):
    lines = ['SMARTFLOW AI - Simulation performance report',
             f'Synthetic traffic | Scenario: {sim.scenario} | Seed: {sim.seed}',
             f'Duration: {sim.time}s | Volume: {sim.volume:.1f}x',
             'Configuration: ' + str(vars(sim.settings)), '']
    for label, engine in (('Fixed time', sim.fixed), ('Adaptive', sim.smart)):
        m = engine.last_metrics
        lines += [label, f"Generated: {m.get('generated', 0)} | Processed: {m.get('processed', 0)} | Exits: {m.get('throughput', 0)}",
                  f"Mean wait: {m.get('waiting', 0)}s | Max wait: {m.get('maxWait', 0)}s",
                  f"Average queue: {m.get('avgQueue', 0)} | Max queue: {m.get('maxQueue', 0)}",
                  f"Congested seconds: {m.get('congestionSeconds', 0)} | Pedestrians served: {m.get('pedestrians', 0)}",
                  f"Mean pedestrian wait: {m.get('pedestrianWait', 0)}s", 'Recent decisions:']
        for d in engine.decisions[-8:]:
            lines.append(f"T+{d['time']} J{d['junction']}: {d.get('phaseName', '')}, {d['duration']}s - {d['reason']}")
        lines.append('')
    a, b = sim.fixed.last_metrics.get('avgQueue', 0), sim.smart.last_metrics.get('avgQueue', 0)
    lines.append(f'Adaptive queue reduction: {100*(a-b)/a:.1f}%' if a else 'Adaptive queue reduction: unavailable (zero baseline)')
    lines.append('Emergency responses:')
    for e in list(sim.emergencies.values())[-20:]:
        lines.append(f"{e['kind']} #{e['id']}: {e['status']}, route {e['route']}, ETA {e.get('eta', 'pending')}s")
    lines.append('Current recommendations:')
    for r in sim.smart.recommendations:
        lines.append(f"{r['location']}: {r['action']} ({r['priority']})")
    return lines


def pdf_report(sim):
    lines = [part for line in report_lines(sim) for part in (textwrap.wrap(line, 90) or [''])]
    pages = [lines[i:i+48] for i in range(0, len(lines), 48)]
    objects = [b'<< /Type /Catalog /Pages 2 0 R >>', b'', b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
    kids = []
    for page in pages:
        page_id = len(objects)+1
        kids.append(f'{page_id} 0 R')
        stream_id = page_id+1
        objects.append(f'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {stream_id} 0 R >>'.encode())
        commands = ['BT /F1 10 Tf 40 754 Td 14 TL']
        for line in page:
            safe = line.encode('ascii', 'replace').decode().replace('\\', '\\\\').replace('(', '\\(').replace(')', '\\)')
            commands.append(f'({safe}) Tj T*')
        content = ('\n'.join(commands)+'\nET').encode()
        objects.append(f'<< /Length {len(content)} >>\nstream\n'.encode()+content+b'\nendstream')
    objects[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>".encode()
    out, offsets = bytearray(b'%PDF-1.4\n'), [0]
    for i, obj in enumerate(objects, 1):
        offsets.append(len(out)); out.extend(f'{i} 0 obj\n'.encode()+obj+b'\nendobj\n')
    xref = len(out)
    out.extend(f'xref\n0 {len(offsets)}\n0000000000 65535 f \n'.encode())
    for offset in offsets[1:]: out.extend(f'{offset:010d} 00000 n \n'.encode())
    out.extend(f'trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF'.encode())
    return bytes(out)
