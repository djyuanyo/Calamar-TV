package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import org.junit.Test;

public final class OwnedIptvRouteTest {
  private static final String HASH = "0123456789abcdef0123456789abcdef";
  private static final String PATH = "/iptv-hls/" + HASH + "/index.m3u8";
  private static final String OLD = "https://video.calamarmenciano.com" + PATH;
  private static final String NEW = "https://video.calamarmenciano.es" + PATH;

  @Test public void migrationsKeepTheExactIdentifierAndNeverReturnTheOldManagedAddress() {
    assertEquals(HASH, OwnedIptvRoute.key(OLD));
    assertEquals(HASH, OwnedIptvRoute.key(NEW));
    assertEquals(NEW, OwnedIptvRoute.canonical(OLD));
    assertEquals(NEW, OwnedIptvRoute.canonical(NEW));
  }

  @Test public void doesNotRewriteExternalOriginsOrUnsignedRouteShapes() {
    for (String address : new String[] {
        "https://video.calamarmenciano.com.example.org" + PATH,
        "https://video.calamarmenciano.com@example.org" + PATH,
        "https://video.calamarmenciano.com:8443" + PATH,
        "http://video.calamarmenciano.com" + PATH,
        OLD + "?other=1", OLD + "#bookmark",
        "https://video.calamarmenciano.com/unknown-file",
        "https://calamartv.b-cdn.net" + PATH}) {
      assertNull(address, OwnedIptvRoute.key(address));
      assertEquals(address, OwnedIptvRoute.canonical(address));
    }
  }
}
