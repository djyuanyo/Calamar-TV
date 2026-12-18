package es.yuanyo.calamartv;

final class UpdateNoticePolicy {
  enum PermissionAction { REGISTER, REQUEST, SETTINGS }
  private UpdateNoticePolicy() {}

  static boolean offer(long firstInstallTime, long lastUpdateTime, int version,
                       int shownVersion, boolean optedIn) {
    return firstInstallTime > 0 && lastUpdateTime >= firstInstallTime && shownVersion < version && !optedIn;
  }

  static PermissionAction permissionAction(boolean available, boolean needsRuntimePermission,
                                            boolean asked, boolean showRationale) {
    if (available) return PermissionAction.REGISTER;
    if (needsRuntimePermission && (!asked || showRationale)) return PermissionAction.REQUEST;
    return PermissionAction.SETTINGS;
  }
}
