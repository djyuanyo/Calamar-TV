package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import org.junit.Test;

public final class SearchTextTest {
  @Test public void matchesChannelAndMovieTitlesWithOrWithoutSpanishAccents() {
    assertTrue(SearchText.contains("Canal Acción HD", "accion"));
    assertTrue(SearchText.contains("Accion", "ACCIÓN"));
    assertTrue(SearchText.contains("Doña Mencía", "dona mencia"));
    assertTrue(SearchText.contains("Película · Comedia romántica", "comedia romantica"));
    assertFalse(SearchText.contains("Noticias", "accion"));
  }

  @Test public void treatsCanonicalAndCompatibilityUnicodeFormsAsTheSameSearch() {
    assertEquals("accion", SearchText.key("Accio\u0301n"));
    assertEquals("pena", SearchText.key("Ｐｅｎ\u0303ａ"));
    assertTrue(SearchText.contains("Canal\u00a0Árabe", "canal  arabe"));
    assertTrue(SearchText.contains("Ma\u00f1ana", "man\u0303ana"));
    assertEquals("", SearchText.key(" \u0301 "));
  }

  @Test public void keepsTheDedicatedLeagueSearchSeparatorBehavior() {
    assertEquals("divisiondefutbol", SearchText.leagueKey("División de Fútbol"));
    assertEquals("laliga2", SearchText.leagueKey("La-Liga 2"));
  }
}
