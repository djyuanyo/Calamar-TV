from datetime import datetime, timezone
import gzip
import unittest
from tdt_epg import build


class GuideTests(unittest.TestCase):
    now = datetime(2026, 12, 16, 20, 0, tzinfo=timezone.utc)

    def test_scopes_and_minimizes_programme_data(self):
        xml = """<tv><channel id="La1.TV"><display-name>La 1</display-name></channel>
        <channel id="Otro.TV"><display-name>Otro</display-name></channel>
        <programme channel="La1.TV" start="20261216203000 +0100" stop="20261216213000 +0100">
        <title>Noticias</title><sub-title>Resumen</sub-title><desc>no se copia</desc></programme>
        <programme channel="Otro.TV" start="20261216203000 +0100" stop="20261216213000 +0100"><title>Otro</title></programme>
        <programme channel="La1.TV" start="20261219120000 +0100" stop="20261219130000 +0100"><title>Lejano</title></programme></tv>"""
        archive, live, count = build(gzip.compress(xml.encode()), {"La1.TV"}, self.now)
        out = gzip.decompress(archive).decode()
        self.assertIn("Noticias", out)
        self.assertIn("Resumen", out)
        self.assertNotIn("Otro", out)
        self.assertNotIn("Lejano", out)
        self.assertNotIn("<desc>", out)
        self.assertEqual((live, count), (1, 1))
        archive, live, _ = build(gzip.compress(('<!DOCTYPE tv SYSTEM "xmltv.dtd">' + xml).encode()),
                                 None, self.now, provider="ripper")
        self.assertIn(b'EPGShare01', gzip.decompress(archive))
        self.assertEqual(live, 2)
        with self.assertRaises(ValueError):
            build(gzip.compress(('<!DOCTYPE tv SYSTEM "elsewhere">' + xml).encode()),
                  None, self.now, provider="ripper")

    def test_rejects_bad_sources(self):
        for xml in ["<foo/>", "<tv/>", "<!DOCTYPE tv><tv/>"]:
            with self.subTest(xml=xml), self.assertRaises(ValueError):
                build(gzip.compress(xml.encode()), {"La1.TV"}, self.now)
