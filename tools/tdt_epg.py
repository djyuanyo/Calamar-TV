"""Publish a small XMLTV guide for the channels already imported into Calamar TV."""
import argparse
from datetime import datetime, timedelta, timezone
import gzip
import io
import json
from pathlib import Path
import xml.etree.ElementTree as ET

ORIGIN = "https://www.tdtchannels.com/epg/TV.xml.gz"
RIPPER = "https://epgshare01.online/epgshare01/epg_ripper_ES1.xml.gz"
MAX_COMPRESSED = 8 * 1024 * 1024
MAX_XML = 48 * 1024 * 1024


def timestamp(raw):
    try:
        if len(raw) != 20:
            return None
        return datetime.strptime(raw, "%Y%m%d%H%M%S %z")
    except (ValueError, OverflowError):
        return None


def build(archive, allowed, now, provider="tdt"):
    if len(archive) > MAX_COMPRESSED:
        raise ValueError("Guía comprimida demasiado grande")
    with gzip.GzipFile(fileobj=io.BytesIO(archive)) as source:
        payload = source.read(MAX_XML + 1)
    if len(payload) > MAX_XML:
        raise ValueError("XML de la guía demasiado grande")
    xml = payload.decode("utf-8-sig")
    if provider == "ripper":
        # The source declares XMLTV's standard external DTD; discard it without resolving it.
        xml = xml.replace('<!DOCTYPE tv SYSTEM "xmltv.dtd">', '', 1)
    if "<!DOCTYPE" in xml or "<!ENTITY" in xml:
        raise ValueError("No se permiten declaraciones DTD en la guía")
    original = ET.fromstring(xml)
    if original.tag != "tv":
        raise ValueError("Formato XMLTV incorrecto")
    guide = ET.Element("tv", {"source-info-name": "EPGShare01" if provider == "ripper" else "TDTChannels",
                               "source-info-url": RIPPER if provider == "ripper" else ORIGIN})
    start_window = now - timedelta(hours=6)
    end_window = now + timedelta(hours=48)
    names = {node.get("id"): (node.findtext("display-name") or node.get("id"))
             for node in original.findall("channel") if node.get("id") and (allowed is None or node.get("id") in allowed)}
    programs = []
    airing = set()
    for node in original.findall("programme"):
        channel = node.get("channel")
        if channel not in names:
            continue
        start = timestamp(node.get("start", ""))
        stop = timestamp(node.get("stop", ""))
        title = (node.findtext("title") or "").strip()[:300]
        if start is None or stop is None or not title or not start < stop or stop <= start_window or start >= end_window:
            continue
        attrs = {key: node.attrib[key] for key in ("channel", "start", "stop")}
        program = ET.Element("programme", attrs)
        ET.SubElement(program, "title").text = title
        subtitle = (node.findtext("sub-title") or "").strip()[:300]
        if subtitle:
            ET.SubElement(program, "sub-title").text = subtitle
        programs.append(program)
        if start <= now < stop:
            airing.add(channel)
    if not airing:
        raise ValueError("La fuente no contiene programación en emisión")
    for identifier, name in sorted(names.items()):
        node = ET.SubElement(guide, "channel", {"id": identifier})
        ET.SubElement(node, "display-name").text = name[:160]
    guide.extend(programs)
    encoded = ET.tostring(guide, encoding="utf-8", xml_declaration=True)
    return gzip.compress(encoded, mtime=0), len(airing), len(programs)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    parser.add_argument("catalog", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--ripper", action="store_true")
    args = parser.parse_args()
    with args.archive.open("rb") as source:
        archive = source.read(MAX_COMPRESSED + 1)
    allowed = None
    if not args.ripper:
        with args.catalog.open(encoding="utf-8") as file:
            allowed = {c["epgId"] for c in json.load(file)["channels"] if c.get("epgId")}
    payload, airing, count = build(archive, allowed, datetime.now(timezone.utc),
                                    provider="ripper" if args.ripper else "tdt")
    temp = args.output.with_suffix(".tmp")
    temp.write_bytes(payload)
    temp.replace(args.output)
    print(f"Guía XMLTV: {airing} canales en emisión; {count} programas.")


if __name__ == "__main__":
    main()
