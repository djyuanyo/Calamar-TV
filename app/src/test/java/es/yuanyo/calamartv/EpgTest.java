package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import java.net.InetAddress;
import org.junit.Test;

public class EpgTest {
  @Test public void acceptsOnlyPublicHttpsGuideEndpoints() {
    assertNotNull(Epg.url("https://guide.example.com/tv.xml.gz"));
    for (String url : new String[] {"http://guide.example.com/tv.xml", "https://user:pass@guide.example.com/tv.xml",
        "https://guide.example.com:8443/tv.xml", "https://guide.local/tv.xml", "https://127.0.0.1/tv.xml",
        "https://guide.example.com/tv.xml?token=abc"})
      assertNull(url, Epg.url(url));
  }

  @Test public void rejectsPrivateAndCarrierNetworkAddresses() throws Exception {
    for (String ip : new String[] {"127.0.0.1", "192.168.3.2", "10.0.0.1", "100.64.1.1",
        "169.254.1.1", "::1", "fc00::1", "fe80::1"})
      assertFalse(ip, Epg.publicAddress(InetAddress.getByName(ip)));
    assertTrue(Epg.publicAddress(InetAddress.getByName("8.8.8.8")));
  }

  @Test public void usesExplicitOffsetsAndExpiresAtEnd() {
    long t = Epg.timestamp("20261219203000 +0100");
    assertEquals(t, Epg.timestamp("20261219193000 +0000"));
    assertTrue(t > 0);
    assertEquals(-1, Epg.timestamp("20260230120000 +0000"));
    Epg.Programme p = new Epg.Programme("Programa", t, t + 60_000);
    assertTrue(p.airs(t));
    assertEquals(50, p.progress(t + 30_000));
    assertFalse(p.airs(t + 60_000));
  }
}
