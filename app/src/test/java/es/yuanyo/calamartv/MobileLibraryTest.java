package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import org.junit.Test;

public final class MobileLibraryTest {
  @Test public void independentAndSingleEpisodeDocumentariesGoInMovies() {
    assertEquals("movies", MobileLibrary.documentaryShelf(0));
    assertEquals("movies", MobileLibrary.documentaryShelf(1));
    assertEquals("Documental · 1 capítulo", MobileLibrary.documentaryBadge(0));
    assertEquals("Documental · 1 capítulo", MobileLibrary.documentaryBadge(1));
  }

  @Test public void DocumentaryWithMultipleEpisodesGoesInSeries() {
    assertEquals("series", MobileLibrary.documentaryShelf(2));
    assertEquals("series", MobileLibrary.documentaryShelf(4));
    assertEquals("Documental · 4 capítulos", MobileLibrary.documentaryBadge(4));
  }
  @Test public void recommendationAlternatesTypesAndDoesNotDuplicateEntries() {
    assertEquals(java.util.Arrays.asList("Film 1", "Series 1", "Doc 1", "Film 2", "Series 2"),
        MobileLibrary.mix(java.util.Arrays.asList(java.util.Arrays.asList("Film 1", "Film 2"),
            java.util.Arrays.asList("Series 1", "Series 2"), java.util.Arrays.asList("Doc 1", "Film 2")), 8));
    assertEquals("Documental", MobileLibrary.typeLabel("documentaries"));
    assertEquals("Serie", MobileLibrary.typeLabel("series"));
    assertEquals("Película", MobileLibrary.typeLabel("movies"));
  }

  @Test public void guideOnlyAcceptsRegularChannelsWithAnAndroidSignal() {
    assertTrue(MobileLibrary.guideEligible(false, false, true));
    assertFalse(MobileLibrary.guideEligible(false, false, false));
    assertFalse(MobileLibrary.guideEligible(false, true, true));
    assertFalse(MobileLibrary.guideEligible(true, false, true));
  }
  @Test public void documentaryLabelIsNotExposedAsAStandaloneGenre() {
    assertTrue(MobileLibrary.isDocumentaryGenre("Documental"));
    assertTrue(MobileLibrary.isDocumentaryGenreRow("genre:DOCUMENTALES"));
    assertTrue(MobileLibrary.isDocumentaryGenreRow("genre:Documentary"));
    assertFalse(MobileLibrary.isDocumentaryGenreRow("top"));
    assertFalse(MobileLibrary.isDocumentaryGenreRow("genre:Ciencia ficción"));
  }
}
