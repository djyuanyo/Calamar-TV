package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import java.io.IOException;
import java.util.Map;
import org.junit.Test;

public class PrivateVodRequestTest {
  private static final String ROOT =
      "https://video.calamarmenciano.es/vod-media/SyntheticTitle12345678/";

  @Test public void restrictsCredentialToExactMediaHostAndPaths() throws Exception {
    assertTrue(PrivateVodRequest.accepts(ROOT + "manifest.m3u8"));
    assertTrue(PrivateVodRequest.accepts(ROOT + "segment/0.ts"));
    for (String invalid : new String[] { ROOT + "media?token=leak", ROOT + "segment/../media",
      ROOT.replace("calamarmenciano.es", "calamarmenciano.es.example.com") + "media",
      ROOT.replace("https:", "http:") + "media", ROOT + "other.css" }) {
      assertFalse(PrivateVodRequest.accepts(invalid));
      assertThrows(IOException.class, () -> PrivateVodRequest.headers(invalid, Map.of(), () -> {
        throw new AssertionError("The token must not be read for this URL");
      }));
    }
  }

  @Test public void carriesOnlyCurrentCredentialAndDoesNotFallBackAfterLogout() throws Exception {
    assertEquals(Map.of("Range","bytes=0-9","Authorization","Bearer now.verified.session"),
        PrivateVodRequest.headers(ROOT + "media",
            Map.of("authorization","old", "Cookie","old", "Referer","old", "Range","bytes=0-9"),
            () -> "now.verified.session"));
    assertThrows(IOException.class, () -> PrivateVodRequest.headers(ROOT + "media", Map.of(), () -> null));
  }
}
