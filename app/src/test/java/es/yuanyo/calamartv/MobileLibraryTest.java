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
}
