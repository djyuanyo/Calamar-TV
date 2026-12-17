package es.yuanyo.calamartv;

/** Presentation grouping only: never replace an item's original catalogue section. */
final class MobileLibrary {
  private MobileLibrary() {}
  static String documentaryShelf(int episodes) { return episodes > 1 ? "series" : "movies"; }
  static String documentaryBadge(int episodes) {
    return episodes > 1 ? "Documental · " + episodes + " capítulos" : "Documental · 1 capítulo";
  }
}
