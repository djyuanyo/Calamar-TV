package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import org.junit.Test;

public final class MobileLibraryTest {
  @Test public void independentAndSingleEpisodeDocumentariesGoInMovies() {
    assertEquals("movies", MobileLibrary.documentaryShelf(0));
    assertEquals("movies", MobileLibrary.documentaryShelf(1));
  }

  @Test public void DocumentaryWithMultipleEpisodesGoesInSeries() {
    assertEquals("series", MobileLibrary.documentaryShelf(2));
    assertEquals("series", MobileLibrary.documentaryShelf(4));
  }
  @Test public void recommendationAlternatesTypesAndDoesNotDuplicateEntries() {
    assertEquals(java.util.Arrays.asList("Film 1", "Series 1", "Doc 1", "Film 2", "Series 2"),
        MobileLibrary.mix(java.util.Arrays.asList(java.util.Arrays.asList("Film 1", "Film 2"),
            java.util.Arrays.asList("Series 1", "Series 2"), java.util.Arrays.asList("Doc 1", "Film 2")), 8));
    assertEquals("Película", MobileLibrary.typeLabel("documentaries", 1));
    assertEquals("Serie", MobileLibrary.typeLabel("documentaries", 2));
    assertEquals("Serie", MobileLibrary.typeLabel("series", 0));
    assertEquals("Película", MobileLibrary.typeLabel("movies", 0));
  }

  @Test public void guideOnlyAcceptsRegularChannelsWithAnAndroidSignal() {
    assertTrue(MobileLibrary.guideEligible(false, false, true));
    assertFalse(MobileLibrary.guideEligible(false, false, false));
    assertFalse(MobileLibrary.guideEligible(false, true, true));
    assertFalse(MobileLibrary.guideEligible(true, false, true));
  }
  @Test public void adultChannelsAreExcludedFromRecents() {
    assertTrue(MobileLibrary.adultCategory("ADULTOS"));
    assertTrue(MobileLibrary.adultCategory("18+"));
    assertFalse(MobileLibrary.adultCategory("Deportes"));
  }
  @Test public void documentaryGenreAliasesAreNormalized() {
    assertTrue(MobileLibrary.isDocumentaryGenre("Documental"));
    assertTrue(MobileLibrary.isDocumentaryGenreRow("genre:DOCUMENTALES"));
    assertTrue(MobileLibrary.isDocumentaryGenreRow("genre:Documentary"));
    assertFalse(MobileLibrary.isDocumentaryGenreRow("top"));
    assertFalse(MobileLibrary.isDocumentaryGenreRow("genre:Ciencia ficción"));
  }
}
