package es.yuanyo.calamartv;

/** Presentation grouping only: never replace an item's original catalogue section. */
final class MobileLibrary {
  private MobileLibrary() {}
  static int documentaryChapters(java.util.List<Library.Episode> episodes) {
    java.util.Set<String> distinct = new java.util.HashSet<>();
    for (Library.Episode ep : episodes) distinct.add(ep.episode > 0 ? ep.season + "/" + ep.episode : ep.id);
    return distinct.size();
  }
  static String documentaryShelf(int episodes) { return episodes > 1 ? "series" : "movies"; }
  static boolean isDocumentaryGenre(String name) {
    String key = SearchText.key(name);
    return "documental".equals(key) || "documentales".equals(key) || "documentary".equals(key)
        || "documentaries".equals(key);
  }

  static boolean isDocumentaryGenreRow(String key) {
    return key.startsWith("genre:") && isDocumentaryGenre(key.substring("genre:".length()));
  }

  static String typeLabel(String originalSection, int episodes) {
    return "series".equals(originalSection) || ("documentaries".equals(originalSection) && episodes > 1)
        ? "Serie" : "Película";
  }
  static boolean adultCategory(String name) {
    return SearchText.key(name).matches("adultos?|adults?|xxx|18\\+");
  }
  static boolean adultChannel(Catalog.Channel channel) {
    return adultCategory(channel.group) || adultCategory(channel.category);
  }

  static boolean guideEligible(boolean event, boolean pending, boolean hasAndroidSignal) {
    return !event && !pending && hasAndroidSignal;
  }

  /** Preferred per-type order supplied by caller; alternate types while they have candidates. */
  static <T> java.util.List<T> mix(java.util.List<java.util.List<T>> groups, int limit) {
    java.util.List<T> out = new java.util.ArrayList<>();
    java.util.Set<T> seen = new java.util.HashSet<>();
    for (int i = 0; out.size() < limit; i++) {
      boolean any = false;
      for (java.util.List<T> group : groups) {
        if (i >= group.size()) continue;
        any = true;
        T item = group.get(i);
        if (seen.add(item)) out.add(item);
        if (out.size() >= limit) break;
      }
      if (!any) break;
    }
    return out;
  }
}
