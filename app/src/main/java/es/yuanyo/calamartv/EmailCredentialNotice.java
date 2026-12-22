package es.yuanyo.calamartv;

/** A failed email sign-in must not reveal account existence or provider to an anonymous caller. */
final class EmailCredentialNotice {
  static String forCode(String code) {
    if (code == null) return null;
    switch (code) {
      case "ERROR_WRONG_PASSWORD":
      case "ERROR_INVALID_CREDENTIAL":
      case "ERROR_INVALID_LOGIN_CREDENTIALS":
      case "ERROR_USER_NOT_FOUND":
        return "El correo o la contraseña no son correctos. Si te registraste con Google, inicia sesión con Google.";
      default: return null;
    }
  }
}
