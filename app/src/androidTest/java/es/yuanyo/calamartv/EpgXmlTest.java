package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.zip.GZIPOutputStream;
import org.junit.Test;

public class EpgXmlTest {
  @Test public void decodesPlainAndGzippedGuidesWithoutGuessingChannels() throws Exception {
    String xml = "<?xml version='1.0'?><tv>"
        + "<programme channel='La1.TV' start='20261219200000 +0100' stop='20261219210000 +0100'>"
        + "<title>Noticias &amp; tiempo</title><title lang='en'>News</title></programme>"
        + "<programme channel='La1.TV' start='20261219210000 +0100' stop='20261219220000 +0100'>"
        + "<title>Siguiente</title></programme></tv>";
    byte[] plain = xml.getBytes(StandardCharsets.UTF_8);
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    try (GZIPOutputStream zipped = new GZIPOutputStream(bytes)) { zipped.write(plain); }
    long now = Epg.timestamp("20261219203000 +0100");
    for (byte[] input : new byte[][] {plain, bytes.toByteArray()}) {
      java.util.Map<String, java.util.List<Epg.Programme>> guide = Epg.parse(new BufferedInputStream(new ByteArrayInputStream(input)), now);
      assertEquals("Noticias & tiempo", Epg.now(guide, "La1.TV", now).title);
      assertNull(Epg.now(guide, "la1.tv", now));
      assertEquals("Siguiente", Epg.now(guide, "La1.TV", now + 30 * 60_000).title);
    }
  }

  @Test public void refusesCustomEntityDeclarations() throws Exception {
    String xml = "<!DOCTYPE tv [<!ENTITY x SYSTEM 'file:///private'>]><tv/>";
    try {
      Epg.parse(new BufferedInputStream(new ByteArrayInputStream(xml.getBytes(StandardCharsets.UTF_8))), 0);
      fail("Custom DTD should be refused");
    } catch (IOException | org.xmlpull.v1.XmlPullParserException expected) { }
  }
}
