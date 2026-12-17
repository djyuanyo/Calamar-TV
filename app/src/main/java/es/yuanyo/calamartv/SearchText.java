package es.yuanyo.calamartv;

import java.text.Normalizer;
import java.util.Locale;
import java.util.regex.Pattern;

/** Search keys only: keep the original spelling, including accents, in the UI and catalogue. */
final class SearchText {
  private static final Pattern MARKS = Pattern.compile("\\p{M}+");
  private static final Pattern SPACES = Pattern.compile("[\\s\\p{Z}]+");
  private static final Pattern NON_WORD = Pattern.compile("[^\\p{L}\\p{N}]+");

  private SearchText() {}

  static String key(String text) {
    if (text == null) return "";
    String decomposed = Normalizer.normalize(text, Normalizer.Form.NFKD).toLowerCase(Locale.ROOT);
    return SPACES.matcher(MARKS.matcher(decomposed).replaceAll("")).replaceAll(" ").trim();
  }

  static boolean contains(String value, String query) {
    return containsKey(value, key(query));
  }

  static boolean containsKey(String value, String queryKey) {
    return queryKey.isEmpty() || key(value).contains(queryKey);
  }

  static String leagueKey(String text) {
    return NON_WORD.matcher(key(text)).replaceAll("");
  }
}
