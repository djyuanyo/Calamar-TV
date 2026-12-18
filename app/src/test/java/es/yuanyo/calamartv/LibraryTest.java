package es.yuanyo.calamartv;
import static org.junit.Assert.*;
import java.util.*;
import org.json.*;
import org.junit.Test;

public class LibraryTest {
  @Test public void readsTheTitleLogoSeparatelyFromPlatformLogos() throws Exception {
    JSONObject title = new JSONObject();
    assertEquals("", new Library.Item(title).titleLogo);
    title.put("tmdb", new JSONObject().put("titleLogo", "https://image.tmdb.org/t/p/w500/title.png")
        .put("logos", new JSONObject().put("Plataforma", "https://image.tmdb.org/t/p/w92/platform.png")));
    Library.Item item = new Library.Item(title);
    assertEquals("https://image.tmdb.org/t/p/w500/title.png", item.titleLogo);
    assertEquals("https://image.tmdb.org/t/p/w92/platform.png", item.logos.get("Plataforma"));
  }

  @Test public void manualTrailerOverridesAndEmptyUsesImage() throws Exception {
    JSONObject title = new JSONObject().put("tmdb", new JSONObject().put("trailer", "abcdefghijk"));
    assertEquals("abcdefghijk", new Library.Item(title).trailer);
    title.put("trailerUrl", "https://youtu.be/12345678901?si=test");
    assertEquals("12345678901", new Library.Item(title).trailer);
    title.put("trailerUrl", "");
    assertEquals("", new Library.Item(title).trailer);
    assertEquals("", Library.youtubeTrailer("https://youtube.com.evil.test/watch?v=abcdefghijk"));
  }

  @Test public void acceptsYouTubeVideosAsCatalogueSources() throws Exception {
    String watch = "https://www.youtube.com/watch?v=12345678901&list=PLExample";
    String embed = "https://www.youtube-nocookie.com/embed/12345678901?playsinline=1&rel=0";
    for (String url : Arrays.asList(watch, "https://youtu.be/12345678901?si=test",
        "https://m.youtube.com/shorts/12345678901", "https://www.youtube.com/live/12345678901", embed)) {
      assertTrue(Library.Media.allowed(url));
      assertEquals(embed, Library.Media.youtubeEmbed(url));
    }
    assertFalse(Library.Media.allowed("https://youtube.com.evil.test/watch?v=12345678901"));
    assertFalse(Library.Media.allowed("https://www.youtube.com/playlist?list=PLExample"));
    assertFalse(Library.Media.allowed("12345678901"));
    assertEquals(watch, new Library.Item(new JSONObject().put("url", watch)).entry("movies", null).getString("url"));
  }

  private static final String JSON = "{\"sections\":{"
      + "\"movies\":[{\"id\":\"mavatar\",\"kind\":\"movie\",\"title\":\"Avatar\",\"year\":2009,\"url\":\"https://calamarmenciano.com/MENCIA%20MEDIA/PELICULAS/Avatar.mkv\","
      + "\"tmdb\":{\"title\":\"Avatar\",\"year\":2009,\"overview\":\"Pandora\",\"genres\":[\"Acción\"],\"cast\":[{\"name\":\"Sam Worthington\",\"character\":\"Jake\"}],\"rating\":7.6,\"votes\":32000,\"runtime\":162}},"
      + "{\"id\":\"mevil\",\"kind\":\"movie\",\"title\":\"Fuera\",\"url\":\"https://example.com/x.mp4\"}],"
      + "\"series\":[{\"id\":\"spaco\",\"kind\":\"tv\",\"title\":\"Los hombres de Paco\",\"episodes\":["
      + "{\"id\":\"e2\",\"season\":10,\"episode\":2,\"url\":\"https://calamarmenciano.com/S/2.mkv\"},"
      + "{\"id\":\"e1\",\"season\":10,\"episode\":1,\"name\":\"Vuelta a empezar\",\"url\":\"https://calamarmenciano.com/S/1.mkv\"},"
      + "{\"id\":\"e3\",\"season\":1,\"episode\":1,\"url\":\"https://calamarmenciano.com/S/0.mkv\"}]}]},"
      + "\"attribution\":\"TMDB\"}";

  @Test public void readsSectionsAndKeepsOnlyHostingFiles() throws Exception {
    Library.Data data = new Library.Data(new JSONObject(JSON));
    assertEquals(1, data.items("movies").size());
    Library.Item avatar = data.items("movies").get(0);
    assertEquals("2009 · 162 min · ★ 7,6 (32.000)", avatar.facts());
    assertEquals("Sam Worthington", avatar.cast.get(0)[0]);
    assertTrue(data.items("documentaries").isEmpty());
  }

  @Test public void groupsEpisodesBySeasonInOrder() throws Exception {
    Library.Item paco = new Library.Data(new JSONObject(JSON)).items("series").get(0);
    Map<Integer, List<Library.Episode>> seasons = paco.seasons();
    assertEquals(Arrays.asList(1, 10), new ArrayList<>(seasons.keySet()));
    Library.Episode first = seasons.get(10).get(0);
    assertEquals("Capítulo 1", first.label());
    assertEquals("Temporada 10", first.seasonLabel());
    assertEquals("Vuelta a empezar", first.title());
    assertEquals("Capítulo 2", paco.episode("e2").title());
    assertEquals("Los hombres de Paco · T10 · Vuelta a empezar", paco.episodeTitle(first));
    assertEquals("2 temporadas · 3 capítulos", paco.facts());
    assertEquals("e1", paco.next(seasons.get(1).get(0)).id);
    assertEquals("e2", paco.next(first).id);
    assertNull(paco.next(paco.episode("e2")));
    JSONObject entry = paco.entry("series", first);
    assertEquals("Temporada 10 · Vuelta a empezar", entry.getString("sub"));
    assertEquals("https://calamarmenciano.com/S/1.mkv", entry.getString("url"));
  }

  @Test public void progressKeepsOneEntryPerSeriesAndDropsWhatWasWatched() throws Exception {
    Library.Item paco = new Library.Data(new JSONObject(JSON)).items("series").get(0);
    JSONObject one = paco.entry("series", paco.episode("e1")), two = paco.entry("series", paco.episode("e2"));
    JSONObject store = Library.Progress.record(new JSONObject(), one, 5000, 1500000, 1);
    assertEquals(0, store.length());
    store = Library.Progress.record(store, one, 600000, 1500000, 2);
    assertEquals(600000, store.getJSONObject("e1").getLong("position"));
    store = Library.Progress.record(store, two, 60000, 1500000, 3);
    assertFalse(store.has("e1"));
    assertTrue(store.has("e2"));
    assertFalse(Library.Progress.finished(50000, 60000));
    assertEquals(0, Library.Progress.record(store, two, 1450000, 1500000, 4).length());
    assertEquals(0, Library.Progress.remove(store, "e2").length());
    for (int i = 0; i < Library.Progress.LIMIT + 3; i++)
      store = Library.Progress.record(store, new JSONObject().put("key", "m" + i).put("section", "movies").put("item", "m" + i), 100000, 3000000, 10 + i);
    List<JSONObject> list = Library.Progress.list(store);
    assertEquals(Library.Progress.LIMIT, list.size());
    assertEquals("m" + (Library.Progress.LIMIT + 2), list.get(0).getString("key"));
    assertEquals("1:02:05", Library.clock(3725000));
    assertEquals("1:15", Library.clock(75000));
  }

  @Test public void progressFromTheWebAndTheAppJoinsByTheLatestChange() throws Exception {
    long now = 1800000000000L;
    JSONObject app = new JSONObject().put("e1", new JSONObject().put("key", "e1").put("section", "series").put("item", "paco").put("episode", "e1")
        .put("name", "Paco").put("url", "https://calamarmenciano.com/S/1.mkv").put("intro_start", 5).put("position", 600000).put("duration", 1500000).put("at", now - 9000));
    JSONObject shared = Library.Progress.toCloud(app, new JSONObject());
    assertEquals(600, shared.getJSONObject("entries").getJSONObject("e1").getLong("position"));
    assertFalse(shared.getJSONObject("entries").getJSONObject("e1").has("url"));
    // The web watched the next episode later and removed a film: both win over this device.
    JSONObject web = new JSONObject("{\"entries\":{\"e2\":{\"key\":\"e2\",\"section\":\"series\",\"item\":\"paco\",\"episode\":\"e2\",\"name\":\"Paco\",\"position\":30,\"duration\":1500,\"at\":"
        + (now - 1000) + "}},\"removed\":{\"f1\":" + (now - 500) + "}}");
    app.put("f1", new JSONObject().put("key", "f1").put("section", "movies").put("item", "film").put("position", 90000).put("at", now - 2000));
    JSONObject merged = Library.Progress.merge(Library.Progress.toCloud(app, new JSONObject()), web, now);
    JSONObject store = Library.Progress.fromCloud(merged, app);
    assertFalse(store.has("e1"));
    assertFalse(store.has("f1"));
    assertEquals(30000, store.getJSONObject("e2").getLong("position"));
    assertEquals(now - 500, merged.getJSONObject("removed").getLong("f1"));
    // Watching the same episode again here keeps what only the app stores (link, marks).
    JSONObject again = Library.Progress.fromCloud(Library.Progress.merge(shared, new JSONObject(), now), app);
    assertEquals("https://calamarmenciano.com/S/1.mkv", again.getJSONObject("e1").getString("url"));
    assertEquals(5, again.getJSONObject("e1").getInt("intro_start"));
    // Removed here: noted, and cleared when it is watched again later.
    JSONObject gone = Library.Progress.removals(app, new JSONObject(), new JSONObject(), now);
    assertEquals(now, gone.getLong("e1"));
    JSONObject back = new JSONObject().put("e1", new JSONObject(app.getJSONObject("e1").toString()).put("at", now + 5));
    assertFalse(Library.Progress.removals(new JSONObject(), back, gone, now + 5).has("e1"));
  }

  @Test public void featuredTitlesAndTheWeeklyTop() throws Exception {
    JSONArray movies = new JSONArray();
    for (int i = 1; i <= 12; i++)
      movies.put(new JSONObject().put("id", "m" + i).put("kind", "movie").put("url", "https://calamarmenciano.com/m" + i + ".mp4")
          .put("tmdb", new JSONObject().put("title", "Peli " + i)).put("trend", 13 - i).put("featured", i == 3 ? 200 : i == 7 ? 100 : 0));
    Library.Data data = new Library.Data(new JSONObject().put("sections", new JSONObject().put("movies", movies)));
    List<Library.Item> featured = data.featured();
    assertEquals(2, featured.size());
    assertEquals("m7", featured.get(0).id);
    assertEquals("m3", featured.get(1).id);
    assertTrue(data.top("series").isEmpty());
    List<Library.Item> top = data.top("movies");
    assertEquals(10, top.size());
    assertEquals("m12", top.get(0).id);
    assertEquals("movies", data.sectionOf(top.get(0)));
    assertEquals("m5", data.find("movies", "m5").id);
    assertNull(data.find("series", "m5"));
  }

  @Test public void documentariesHaveTheSameTopOnHomeAndTheirSection() throws Exception {
    JSONArray documentaries = new JSONArray();
    String url = "https://calamarmenciano.com/documentary.mp4";
    assertTrue(Library.Media.allowed(url));
    for (int i = 1; i <= 12; i++) {
      JSONObject documentary = new JSONObject().put("id", "d" + i).put("tmdb", new JSONObject().put("id", i).put("votes", i));
      if (i % 2 == 0) {
        JSONObject episode = new JSONObject().put("id", "e1").put("season", 1).put("episode", 1).put("url", url);
        documentary.put("kind", "tv").put("episodes", new JSONArray().put(episode));
      } else documentary.put("kind", "movie").put("url", url);
      documentaries.put(documentary);
    }
    Library.Data data = new Library.Data(new JSONObject().put("sections", new JSONObject().put("documentaries", documentaries)));
    List<Library.Item> top = data.top("documentaries");
    assertEquals(10, top.size());
    assertEquals("d12", top.get(0).id);
    List<Library.Row> rows = Library.browseRows("documentaries", data.items("documentaries"), new HashSet<>(), "", 0);
    Library.Row row = rows.stream().filter(r -> r.key.equals("top")).findFirst().get();
    assertEquals("Top 10 de documentales", row.title);
    assertEquals(top, row.items);
    documentaries.getJSONObject(0).put("trend", 1);
    Library.Data ranked = new Library.Data(new JSONObject().put("sections", new JSONObject().put("documentaries", documentaries)));
    assertEquals("d1", ranked.top("documentaries").get(0).id);
  }

  @Test public void visibilityIsAnOptionalBoolean() throws Exception {
    JSONObject catalog = new JSONObject("{\"channels\":[],\"featured\":[],\"hidden\":[]}");
    assertFalse(Library.visible(catalog));
    catalog.put("libraryVisible", true); SharedCatalog.validate(catalog);
    assertTrue(Library.visible(catalog));
    catalog.put("libraryVisible", "sí");
    try { SharedCatalog.validate(catalog); fail("Text accepted"); } catch (JSONException expected) {}
    assertEquals("series", Library.section("Series")); assertNull(Library.section("Canales"));
  }

  @Test public void googleDriveVideosArePlayableButNotOtherSites() {
    assertTrue(Library.Media.allowed("https://www.googleapis.com/drive/v3/files/1AbC_d-9?alt=media&key=AIzaX"));
    assertTrue(Library.Media.allowed("https://calamarmenciano.com/MENCIA%20MEDIA/a.mkv"));
    assertFalse(Library.Media.allowed("https://www.googleapis.com/youtube/v3/videos"));
    assertFalse(Library.Media.allowed("http://www.googleapis.com/drive/v3/files/1AbC"));
    assertFalse(Library.Media.allowed("https://example.com/drive/v3/files/1AbC"));
    assertTrue(Library.Media.allowed("https://lulustream.com/abcd1234efgh"));
    assertEquals("https://luplaylu.com/e/abcd1234efgh", Library.Media.embed("https://www.luluvdo.com/d/abcd1234efgh.html"));
    assertEquals("https://luplaylu.com/e/abcd1234efgh", Library.Media.embed("https://lulustream.com/e/abcd1234efgh"));
    assertNull(Library.Media.embed("https://lulustream.com/fld/h9vd4z179z"));
    assertEquals("https://luplaylu.com/e/duj5ak4x5waa", Library.Media.embed("https://luluvido.com/d/duj5ak4x5waa"));
    assertEquals("https://calamarmenciano.es/calamar-lulu.php?code=bq4heljir3hb&hls=1", Library.Media.hosting("https://lulustream.com/bq4heljir3hb"));
    assertNull(Library.Media.hosting("https://example.com/video.mp4"));
    // Same address as playerPageRelay() on the web.
    assertEquals("https://calamarmenciano.com/calamar-player.php?page=https%3A%2F%2Fzicotv.cc%2Fapi%2Fplayer%2F1%3Fa%3D1%26b%3D2&hls=1", Library.playerRelay(" https://zicotv.cc/api/player/1?a=1&b=2 "));
    assertNull(Library.Media.embed("http://lulustream.com/abcd1234efgh"));
    assertNull(Library.Media.embed("https://lulustream.com.evil.com/abcd1234efgh"));
  }

  @Test public void newLuluStreamDomainsKeepMoviesAndSeriesInTheCatalogue() throws Exception {
    String old = "https://luluvido.com/abc123def456";
    String newer = "https://luplaylu.com/d/abc123def456";
    String chapter = "https://lplaygo.com/e/episode12345";
    Library.Item newFilm = new Library.Item(new JSONObject().put("url", newer));
    assertTrue(newFilm.playable());
    Library.Item migrated = new Library.Item(new JSONObject().put("url", old).put("luluUrl", newer));
    assertEquals(newer, migrated.url);
    assertTrue(migrated.playable());
    Library.Item show = new Library.Item(new JSONObject().put("kind", "tv")
        .put("episodes", new JSONArray().put(new JSONObject().put("id", "episode-1").put("episode", 1).put("url", chapter))));
    assertTrue(show.playable());
    assertEquals("https://luplaylu.com/d/episode12345", show.episodes.get(0).url);
    assertEquals("https://calamarmenciano.es/calamar-lulu.php?code=episode12345&hls=1", Library.Media.hosting(chapter));
    assertFalse(Library.Media.allowed("https://www.luplaylu.com.invalid/abc123def456"));
    assertFalse(Library.Media.allowed("https://test@www.luplaylu.com/abc123def456"));
    assertFalse(Library.Media.allowed("https://www.luplaylu.com:9443/abc123def456"));
    String other = "https://www.luplaylu.com/another12345";
    assertEquals(newer, new Library.Item(new JSONObject().put("url", old).put("luluUrl", other)).url);
    assertEquals("https://luplaylu.com/d/abc123def456?track=es#t=15", LibraryRoutes.luluCatalogLink("https://www.luplaylu.com/abc123def456.html?track=es#t=15"));
    assertEquals(newer, LibraryRoutes.luluCatalogLink(newer));
    assertEquals("https://example.com/movie.mp4", LibraryRoutes.luluCatalogLink("https://example.com/movie.mp4"));
    JSONObject movies = new JSONObject().put("id", "movie-1").put("url", newer);
    JSONObject series = new JSONObject().put("id", "show-1").put("kind", "tv")
        .put("episodes", new JSONArray().put(new JSONObject().put("id", "episode-1").put("episode", 1).put("url", chapter)));
    Library.Data catalogue = new Library.Data(new JSONObject().put("sections", new JSONObject()
        .put("movies", new JSONArray().put(movies)).put("series", new JSONArray().put(series))));
    assertEquals("movie-1", catalogue.items("movies").get(0).id);
    assertEquals("show-1", catalogue.items("series").get(0).id);
  }

  @Test public void skipIntroAndNextEpisode() throws Exception {
    JSONObject skip = new JSONObject("{\"intro\":[30,105],\"credits\":45,\"seasons\":{\"2\":{\"intro\":[10,70]}}}");
    assertArrayEquals(new int[] {30, 105, 45, -1, 45}, Library.skipMarks(skip, 1));
    assertArrayEquals(new int[] {10, 70, 45, -1, 45}, Library.skipMarks(skip, 2));
    assertArrayEquals(new int[] {-1, -1, 30, -1, 0}, Library.skipMarks(new JSONObject(), 1));
    int[] marks = Library.skipMarks(skip, 1);
    assertEquals(0, Library.skipButton(marks, 29000, 2400000, true));
    assertEquals(1, Library.skipButton(marks, 30000, 2400000, true));
    assertEquals(0, Library.skipButton(marks, 104500, 2400000, true));
    assertEquals(2, Library.skipButton(marks, 2356000, 2400000, true));
    assertEquals(0, Library.skipButton(marks, 2356000, 2400000, false));
    assertEquals(0, Library.skipButton(marks, 2356000, -1, true));
    Library.Item paco = new Library.Item(new JSONObject("{\"id\":\"s1\",\"kind\":\"tv\",\"title\":\"Paco\",\"skip\":{\"intro\":[30,90]},\"episodes\":["
        + "{\"id\":\"a\",\"season\":1,\"episode\":1,\"url\":\"https://lulustream.com/aaaaaaaaaaaa\"},{\"id\":\"b\",\"season\":1,\"episode\":2,\"url\":\"https://lulustream.com/bbbbbbbbbbbb\"}]}"));
    JSONObject first = paco.entry("series", paco.episodes.get(0)), last = paco.entry("series", paco.episodes.get(1));
    assertEquals(30, first.getInt("intro_start"));
    assertEquals(90, first.getInt("intro_end"));
    assertEquals(30, first.getInt("credits"));
    assertTrue(first.getBoolean("has_next"));
    assertFalse(last.getBoolean("has_next"));
    assertTrue(first.getBoolean("manual_intro"));
    assertFalse(first.getBoolean("manual_credits"));
    // TheIntroDB (Breaking Bad 1x01): intro 3:48–4:06, credits from 57:11; «Siguiente capítulo» from there.
    int[] found = Library.introDbMarks(new JSONObject("{\"tvdb_id\":81189,\"type\":\"tv\",\"season\":1,\"episode\":1,"
        + "\"intro\":[{\"start_ms\":228664,\"end_ms\":246143}],\"credits\":[{\"start_ms\":3431000,\"end_ms\":null}]}"));
    assertArrayEquals(new int[] {228, 246, 3431}, found);
    assertArrayEquals(new int[] {-1, -1, -1}, Library.introDbMarks(new JSONObject("{\"intro\":[],\"credits\":[]}")));
    int[] auto = {228, 246, 30, 3431, 0};
    assertEquals(0, Library.skipButton(auto, 3430000, 3480000, true));
    assertEquals(2, Library.skipButton(auto, 3431000, 3480000, true));
  }

  private static Library.Item film(String id, int year, String extra, String tmdb) throws Exception {
    return new Library.Item(new JSONObject("{\"id\":\"" + id + "\",\"kind\":\"movie\",\"url\":\"https://example.com/a.mp4\"" + extra
        + ",\"tmdb\":{\"title\":\"" + id + "\",\"year\":" + year + ",\"genres\":[\"Drama\"]" + tmdb + "}}"));
  }

  @Test public void filtersReleasesAndNewArrivalsLikeTheWeb() throws Exception {
    long now = SportsCatalog.instant("2026-10-28T12:00:00Z");
    Library.Item fresh = film("nueva", 2026, ",\"addedAt\":\"2026-10-20\"", ",\"providers\":[\"Netflix\"],\"released\":\"2026-09-01\",\"rating\":7");
    Library.Item oldAdded = film("vieja", 2019, ",\"addedAt\":\"2026-10-25\"", ",\"rating\":8");
    Library.Item release = film("estreno", 2026, ",\"addedAt\":\"2026-08-01\"", ",\"released\":\"2026-02-01\"");
    Library.Item classic = film("clasica", 1998, "", "");
    List<Library.Item> all = Arrays.asList(fresh, oldAdded, release, classic);
    assertTrue(Library.newArrival(fresh, now));
    assertFalse(Library.newArrival(oldAdded, now));
    assertFalse(Library.newArrival(release, now));
    assertEquals(Arrays.asList(fresh), Library.filter(all, "", 0, "", "nuevas", "", now));
    assertEquals(Arrays.asList(fresh, release), Library.filter(all, "", 0, "", "estrenos", "", now));
    assertEquals(Arrays.asList(fresh), Library.filter(all, "", 0, "Netflix", "", "", now));
    assertEquals(Arrays.asList(classic), Library.filter(all, "", 1998, "", "", "", now));
    assertEquals(Arrays.asList(oldAdded, fresh, release, classic), Library.filter(all, "", 0, "", "", "added", now));
  }

  private static Library.Item titled(String id, String genres, String countries, String providers, String extra) throws Exception {
    return new Library.Item(new JSONObject("{\"id\":\"" + id + "\",\"kind\":\"movie\",\"url\":\"https://example.com/a.mp4\"" + extra
        + ",\"tmdb\":{\"id\":" + id.length() + ",\"title\":\"" + id + "\",\"genres\":[" + genres + "],\"countries\":[" + countries + "],\"providers\":[" + providers + "]}}"));
  }

  @Test public void sectionPageRowsMatchTheWeb() throws Exception {
    long now = SportsCatalog.instant("2026-10-28T12:00:00Z");
    List<Library.Item> items = Arrays.asList(
        titled("torrente", "\"Comedia\"", "\"ES\"", "\"Netflix\"", ",\"trend\":2,\"addedAt\":\"2026-10-01\""),
        titled("weapons", "\"Terror\",\"Misterio\"", "\"US\"", "", ",\"trend\":1,\"year\":2026,\"addedAt\":\"2026-10-20\""),
        titled("kraven", "\"Acción\",\"Ciencia ficción\"", "\"US\"", "\"Netflix\"", ""),
        titled("ozark", "\"Western\"", "\"US\"", "\"Netflix\"", ""));
    List<String> titles = new ArrayList<>();
    Map<String, Library.Row> by = new HashMap<>();
    for (Library.Row row : Library.browseRows("movies", items, new HashSet<String>(), "Yuanyo", now)) { titles.add(row.title); by.put(row.key, row); }
    assertEquals(Arrays.asList("Películas españolas", "Recomendaciones de hoy para ti", "Las 2 películas más populares de la semana",
        "Novedades en Calamar TV", "Seguir viendo para Yuanyo", "Ciencia ficción y fantasía", "¿Quieres echarte unas risas?",
        "Acción a tope", "Misterios por resolver", "Películas de western"), titles);
    assertEquals("weapons", by.get("top").items.get(0).id);
    assertEquals("top", by.get("top").kind);
    assertEquals("big", by.get("new").kind);
    assertEquals(1, by.get("new").items.size());
    assertEquals("weapons", by.get("new").items.get(0).id);
  }

  @Test public void dailyPicksAndHalloweenMatchTheWeb() throws Exception {
    assertEquals(0.8042505686171353, Library.dailyLuck("2026-10-28", "mavatar"), 1e-12);
    assertEquals(0.7184240000788122, Library.dailyLuck("2026-10-29", "sñ"), 1e-12);
    assertFalse(Library.halloweenOn(SportsCatalog.instant("2026-09-30T12:00:00Z")));
    assertTrue(Library.halloweenOn(SportsCatalog.instant("2026-10-01T08:00:00Z")));
    assertTrue(Library.halloweenOn(SportsCatalog.instant("2026-11-02T22:30:00Z")));
    assertFalse(Library.halloweenOn(SportsCatalog.instant("2026-11-02T23:30:00Z")));
    Library.Data data = new Library.Data(new JSONObject("{\"sections\":{\"movies\":[{\"id\":\"m\",\"kind\":\"movie\",\"url\":\"https://calamarmenciano.com/M.mkv\",\"tmdb\":{\"title\":\"M\",\"genres\":[\"Terror\"]}},"
        + "{\"id\":\"n\",\"kind\":\"movie\",\"url\":\"https://calamarmenciano.com/N.mkv\",\"tmdb\":{\"title\":\"N\",\"genres\":[\"Drama\"]}}]}}"));
    List<Object[]> horror = Library.horror(data);
    assertEquals(1, horror.size());
    assertEquals("movies", horror.get(0)[0]);
  }

  private static Library.Item show(String id, String added, String... days) throws Exception {
    StringBuilder episodes = new StringBuilder();
    for (int i = 0; i < days.length; i++)
      episodes.append(i > 0 ? "," : "").append("{\"id\":\"").append(id).append(i).append("\",\"season\":1,\"episode\":").append(i + 1)
          .append(",\"url\":\"https://calamarmenciano.com/").append(id).append(i).append(".mkv\"").append(days[i].isEmpty() ? "" : ",\"aired\":\"" + days[i] + "\"").append("}");
    return new Library.Item(new JSONObject("{\"id\":\"" + id + "\",\"kind\":\"tv\",\"addedAt\":\"" + added + "\",\"episodes\":[" + episodes
        + "],\"tmdb\":{\"id\":9,\"title\":\"" + id + "\",\"year\":2019,\"providers\":[\"Netflix\"],\"logos\":{\"Netflix\":\"https://image.tmdb.org/t/p/w154/n.jpg\"}}}"));
  }

  @Test public void newEpisodesNewsSliderAndPlatformsMatchTheWeb() throws Exception {
    long now = SportsCatalog.instant("2026-10-28T12:00:00Z");
    Library.Item fresh = show("a", "2026-01-10", "2026-01-10", "2026-10-25");
    assertTrue(Library.newEpisode(fresh, now));
    assertEquals("Nuevo episodio", Library.posterLabel(fresh, now));
    assertFalse(Library.newEpisode(show("b", "2026-01-10", "2026-01-10", "2026-10-01"), now));
    assertFalse(Library.newEpisode(show("c", "2026-10-27", "2009-03-01", "2009-03-08"), now));
    assertFalse(Library.newEpisode(show("d", "2026-01-10", "", ""), now));
    Library.Item arrived = titled("m", "", "", "\"Disney Plus\"", ",\"year\":2026,\"addedAt\":\"2026-10-20\"");
    Library.Item top = titled("t", "", "", "\"Disney Plus\"", ",\"trend\":1");
    assertEquals(Arrays.asList(fresh, arrived), Library.freshTitles(Arrays.asList(arrived, fresh, top), now));
    assertEquals(Arrays.asList(fresh, arrived, top), Library.heroTitles(Arrays.asList(top, arrived, fresh), now, 8));
    List<String[]> platforms = Library.platforms(Arrays.asList(arrived, top, fresh));
    assertEquals("Disney Plus", platforms.get(0)[0]);
    assertEquals("2", platforms.get(0)[2]);
    assertEquals("https://image.tmdb.org/t/p/w154/n.jpg", platforms.get(1)[1]);
  }

  @Test public void platformSettingsFromTheAdminPageMatchTheWeb() throws Exception {
    Library.Item a = titled("a", "", "", "\"Netflix\",\"Max\",\"Filmin\"", "");
    Library.Item b = titled("b", "", "", "\"Netflix\",\"Max\"", "");
    JSONArray settings = new JSONArray("[{\"name\":\"Filmin\",\"logo\":\"https://mio/filmin.png\"},{\"name\":\"Max\",\"hidden\":true}]");
    List<String[]> out = Library.platforms(Arrays.asList(a, b), settings);
    assertEquals(2, out.size());
    assertEquals("Filmin", out.get(0)[0]);
    assertEquals("https://mio/filmin.png", out.get(0)[1]);
    assertEquals("Netflix", out.get(1)[0]);
  }

  @Test public void christmasReplacesOnlyTheMovieBanner() throws Exception {
    long now = SportsCatalog.instant("2026-12-17T12:00:00Z");
    Library.Item christmas = titled("Una Nochebuena diferente", "\"Comedia\"", "", "", "");
    Library.Item horror = titled("Sombras", "\"Terror\"", "", "", "");
    List<Library.Item> items = Arrays.asList(christmas, horror);
    List<Library.Row> movieRows = Library.browseRows("movies", items, new HashSet<String>(), "", now);
    assertTrue(movieRows.stream().anyMatch(row -> Library.CHRISTMAS_TITLE.equals(row.title)
        && "christmas".equals(row.kind) && row.items.equals(Arrays.asList(christmas))));
    assertFalse(movieRows.stream().anyMatch(row -> "horror".equals(row.kind)));
    assertEquals(Arrays.asList(horror), Library.filter(items, "Terror", 0, "", "", "", now));
    assertTrue(Library.browseRows("series", items, new HashSet<String>(), "", now).stream()
        .anyMatch(row -> "horror".equals(row.kind)));
  }

  @Test public void christmasCatalogUsesMetadataAndHasNoCollectionLimit() throws Exception {
    Library.Item classic = titled("Solo en casa 2: Perdido en Nueva York", "", "", "", "");
    Library.Item unrelated = titled("Elfo del bosque", "", "", "", "");
    Library.Item series = new Library.Item(new JSONObject().put("id", "series").put("kind", "tv")
        .put("title", "Navidad"));
    Library.Item original = new Library.Item(new JSONObject().put("id", "original").put("kind", "movie")
        .put("title", "Un viaje").put("tmdb", new JSONObject().put("original_title", "Christmas Journey")));
    Library.Item tagged = new Library.Item(new JSONObject().put("id", "tagged").put("kind", "movie")
        .put("title", "El regreso").put("tmdb", new JSONObject().put("keywords", new JSONObject()
            .put("keywords", new JSONArray().put(new JSONObject().put("name", "Santa Claus"))))));
    Library.Item synopsis = new Library.Item(new JSONObject().put("id", "synopsis").put("kind", "movie")
        .put("title", "De vuelta").put("tmdb", new JSONObject().put("overview", "Viaja a casa en Nochebuena.")));
    List<Library.Item> items = new ArrayList<>(Arrays.asList(classic, original, tagged, synopsis, unrelated, series, classic));
    for (int i = 0; i < 45; i++) items.add(titled("Navidad " + i, "", "", "", ""));
    List<Library.Item> found = Library.christmasMovies(items);
    assertEquals(49, found.size());
    assertTrue(found.containsAll(Arrays.asList(classic, original, tagged, synopsis)));
    assertFalse(found.contains(unrelated));
    assertFalse(found.contains(series));
    assertEquals(found.size(), Library.filter(found, Library.CHRISTMAS_TITLE, 0, "", "", "", 0).size());
  }

  @Test public void titlePageDataMatchesTheWeb() throws Exception {
    Library.Item a = new Library.Item(new JSONObject("{\"id\":\"a\",\"kind\":\"movie\",\"url\":\"https://calamarmenciano.com/a.mkv\",\"tmdb\":{\"title\":\"A\",\"genres\":[\"Drama\",\"Crimen\"],\"trailer\":\"dQw4w9WgXcQ\",\"creators\":[\"Said Chamie\",\"Claudia Sánchez\"]}}"));
    Library.Item bad = new Library.Item(new JSONObject("{\"id\":\"x\",\"kind\":\"movie\",\"url\":\"https://calamarmenciano.com/x.mkv\",\"tmdb\":{\"title\":\"X\",\"trailer\":\"<script>\"}}"));
    assertEquals("dQw4w9WgXcQ", a.trailer);
    assertEquals("", bad.trailer);
    assertEquals(Arrays.asList("Said Chamie", "Claudia Sánchez"), a.creators);
    Library.Data data = new Library.Data(new JSONObject("{\"sections\":{\"movies\":["
        + "{\"id\":\"a\",\"kind\":\"movie\",\"url\":\"https://calamarmenciano.com/a.mkv\",\"tmdb\":{\"title\":\"A\",\"genres\":[\"Drama\",\"Crimen\"]}},"
        + "{\"id\":\"b\",\"kind\":\"movie\",\"url\":\"https://calamarmenciano.com/b.mkv\",\"tmdb\":{\"title\":\"B\",\"genres\":[\"Drama\",\"Crimen\"],\"rating\":5}},"
        + "{\"id\":\"c\",\"kind\":\"movie\",\"url\":\"https://calamarmenciano.com/c.mkv\",\"tmdb\":{\"title\":\"C\",\"genres\":[\"Drama\"],\"rating\":9}},"
        + "{\"id\":\"d\",\"kind\":\"movie\",\"url\":\"https://calamarmenciano.com/d.mkv\",\"tmdb\":{\"title\":\"D\",\"genres\":[\"Western\"]}}]}}"));
    List<String> similar = new ArrayList<>();
    for (Library.Item item : Library.similar(data, "movies", data.items("movies").get(0), 12)) similar.add(item.id);
    assertEquals(Arrays.asList("b", "c"), similar);
    Library.Item paco = new Library.Data(new JSONObject(JSON)).items("series").get(0);
    assertEquals("e3", Library.resumeEpisode(paco, new JSONObject()).id);
    assertEquals("e2", Library.resumeEpisode(paco, new JSONObject("{\"e1\":{\"at\":5},\"e2\":{\"at\":9}}")).id);
    assertEquals("documentales", Library.page("documentaries"));
  }

  @Test public void anonmp4LinksOpenItsEmbedPage() {
    assertEquals("https://anonmp4.art/embed/ESuKsItGgV4rMAE", Library.Media.anonmp4("https://anonmp4.art/v/ESuKsItGgV4rMAE"));
    assertNull(Library.Media.anonmp4("http://anonmp4.art/v/ESuKsItGgV4rMAE"));
    assertNull(Library.Media.anonmp4("https://anonmp4.art.evil.com/v/ESuKsItGgV4rMAE"));
    assertTrue(Library.Media.allowed("https://anonmp4.art/v/ESuKsItGgV4rMAE"));
  }

  @Test public void similarPutsTheSameSagaFirst() {
    assertEquals("torrente", Library.sagaName("Torrente 2: Misión en Marbella"));
    assertEquals("torrente", Library.sagaName("Torrente, el brazo tonto de la ley"));
    assertEquals("rocky", Library.sagaName("Rocky IV"));
    assertEquals(2, Library.titleRelation("Torrente 3: El protector", "Torrente 5: Operación Eurovegas"));
    assertEquals(1, Library.titleRelation("Harry Potter y la piedra filosofal", "Harry Potter y la cámara secreta"));
    assertEquals(0, Library.titleRelation("La vida es bella", "La vida de Brian"));
  }

  @Test public void recommendedWeighsTheCategoriesWatchedAndLiked() throws Exception {
    JSONObject movie = new JSONObject();
    JSONArray items = new JSONArray();
    String[][] all = {{"seen", "Terror", "5"}, {"t1", "Terror", "6"}, {"t2", "Terror", "7"}, {"c1", "Comedia", "9"}};
    for (String[] m : all) items.put(new JSONObject().put("id", m[0]).put("kind", "movie").put("title", m[0]).put("url", "https://www.googleapis.com/drive/v3/files/" + m[0] + "?alt=media")
        .put("tmdb", new JSONObject().put("id", m[0].length()).put("title", m[0]).put("rating", Double.parseDouble(m[2])).put("genres", new JSONArray().put(m[1]))));
    Library.Data data = new Library.Data(new JSONObject().put("sections", new JSONObject().put("movies", items)));
    List<JSONObject> seen = Collections.singletonList(new JSONObject().put("page", "peliculas").put("item", "seen"));
    List<String> ids = new ArrayList<>();
    for (Library.Item item : Library.recommended(data, seen, Collections.<JSONObject>emptyList(), 10)) ids.add(item.id);
    assertEquals(Arrays.asList("t2", "t1"), ids);
    assertTrue(Library.recommended(data, Collections.<JSONObject>emptyList(), Collections.<JSONObject>emptyList(), 10).isEmpty());
  }

  @Test public void gateSlidesAlternateTheTopOfFilmsAndSeries() throws Exception {
    JSONArray movies = new JSONArray(), series = new JSONArray();
    for (int i = 1; i <= 2; i++) {
      movies.put(new JSONObject().put("id", "m" + i).put("kind", "movie").put("title", "Peli " + i).put("trend", i).put("url", "https://www.googleapis.com/drive/v3/files/m" + i + "?alt=media")
          .put("tmdb", new JSONObject().put("id", i).put("title", "Peli " + i).put("backdrop", "https://image.tmdb.org/m" + i + ".jpg")));
      series.put(new JSONObject().put("id", "s" + i).put("kind", "tv").put("title", "Serie " + i).put("trend", i)
          .put("tmdb", new JSONObject().put("id", 10 + i).put("title", "Serie " + i).put("backdrop", "https://image.tmdb.org/s" + i + ".jpg"))
          .put("episodes", new JSONArray().put(new JSONObject().put("id", "e" + i).put("season", 1).put("episode", 1).put("url", "https://www.googleapis.com/drive/v3/files/e" + i + "?alt=media"))));
    }
    Library.Data data = new Library.Data(new JSONObject().put("sections", new JSONObject().put("movies", movies).put("series", series)));
    List<String> labels = new ArrayList<>();
    for (String[] slide : Library.gateSlides(data, 12)) labels.add(slide[0] + " · " + slide[2]);
    assertEquals(Arrays.asList("Peli 1 · N.º 1 en películas hoy", "Serie 1 · N.º 1 en series hoy", "Peli 2 · N.º 2 en películas hoy", "Serie 2 · N.º 2 en series hoy"), labels);
  }

  @Test public void syncsEpisodeHistoryWithTheWebAndOpensTheMostRecentSeason() throws Exception {
    assertEquals("eh02fb12f26b07e1a2c6", EpisodeHistory.documentId("p123", "documentales", "s42"));
    Library.Item item = new Library.Data(new JSONObject(JSON)).items("series").get(0);
    JSONObject first = new JSONObject().put("recent", new JSONObject().put("episode", "e1").put("at", 90))
        .put("watched", new JSONObject().put("e1", 90));
    JSONObject second = new JSONObject().put("recent", new JSONObject().put("episode", "e3").put("at", 30))
        .put("watched", new JSONObject().put("e3", 30));
    JSONObject history = EpisodeHistory.merge(first, second);
    assertEquals(90L, EpisodeHistory.watchedAt(history, "e1"));
    assertEquals(30L, EpisodeHistory.watchedAt(history, "e3"));
    assertEquals(10, Library.defaultSeason(item, new JSONObject(), history));
    assertEquals("e2", Library.resumeEpisode(item, new JSONObject(), history).id);
    JSONObject newer = new JSONObject().put("e3", new JSONObject().put("at", 100));
    assertEquals(1, Library.defaultSeason(item, newer, history));
  }

  @Test public void listsDatedPremieresWithoutStartingThem() throws Exception {
    JSONObject metadata = new JSONObject().put("season", 2).put("episode", 1)
        .put("name", "Estreno").put("aired", "2099-11-12");
    JSONObject uploaded = new JSONObject().put("season", 1).put("episode", 1).put("id", "e1")
        .put("url", "https://calamarmenciano.com/S/0.mkv");
    Library.Item item = new Library.Item(new JSONObject().put("id", "spaco").put("kind", "tv")
        .put("episodes", new JSONArray().put(uploaded)).put("tmdb", new JSONObject().put("nextEpisode", metadata)));
    Library.Episode premiere = item.seasons().get(2).get(0);
    assertTrue(premiere.upcoming());
    assertEquals("Temporada 2 el 12 de noviembre de 2099", item.premiereNotice("2099-11-11"));
    assertEquals(1, Library.defaultSeason(item, new JSONObject(), new JSONObject()));
    assertFalse(item.seasons("2099-11-12").get(2).get(0).available());
    assertEquals("Estrenado Ayer", item.seasons("2099-11-13").get(2).get(0).premiereLabel("2099-11-13"));
    assertFalse(item.seasons("2099-11-14").containsKey(2));
    assertEquals("Estreno el 12 de noviembre de 2099", premiere.premiereLabel("2099-11-11"));
    assertNull(item.next(item.episode("e1")));
    assertEquals("e1", Library.resumeEpisode(item, new JSONObject()).id);
    JSONObject regular = new JSONObject().put("season", 1).put("episode", 2).put("aired", "2099-11-12");
    JSONObject seasonDate = new JSONObject().put("season", 2).put("aired", "2099-11-14");
    JSONObject tmdb = new JSONObject().put("nextEpisode", regular);
    JSONObject series = new JSONObject().put("kind", "tv").put("tmdb", tmdb);
    assertEquals("Próximo estreno · T1:E2 · Estreno el 12 de noviembre de 2099",
        new Library.Item(series).premiereNotice("2099-11-11"));
    assertEquals("Estreno Hoy · T1:E2", new Library.Item(series).premiereNotice("2099-11-12"));
    tmdb.remove("nextEpisode");
    tmdb.put("lastEpisode", regular);
    JSONObject linked = new JSONObject().put("season", 1).put("episode", 2).put("id", "e2")
        .put("url", "https://calamarmenciano.com/S/2.mkv");
    series.put("episodes", new JSONArray().put(linked));
    assertEquals("Estrenado Hoy · T1:E2", new Library.Item(series).premiereNotice("2099-11-12"));
    tmdb.put("seasonPremieres", new JSONArray().put(seasonDate));
    assertEquals("Temporada 2 el 14 de noviembre de 2099", new Library.Item(series).premiereNotice("2099-11-11"));
    assertTrue(new Library.Item(series).premiereNotice("2099-11-15").isEmpty());
  }

  @Test public void premiereLabelsUseMadridDaysAcrossYearBoundaries() throws Exception {
    String today = Library.madridDay(SportsCatalog.instant("2026-12-31T23:30:00Z"));
    assertEquals("2027-01-01", today);
    JSONObject data = new JSONObject().put("id", "pending").put("aired", today);
    assertEquals("Estreno Hoy", new Library.Episode(data).premiereLabel(today));
    data.put("url", "https://calamarmenciano.com/S/2.mkv");
    assertEquals("Estrenado Hoy", new Library.Episode(data).premiereLabel(today));
    assertEquals("Estrenado Ayer", new Library.Episode(data, "2026-12-31").premiereLabel(today));
    assertEquals("", new Library.Episode(data, "2026-12-30").premiereLabel(today));
  }
}
