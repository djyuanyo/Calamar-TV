package es.yuanyo.calamartv;

/** A public release can be shown to everyone; preview eligibility comes from the verified role. */
final class UpdateAudience {
  private UpdateAudience() {}

  static boolean eligible(String mode, boolean verifiedAdministrator) {
    return verifiedAdministrator || "all".equals(mode);
  }
}
