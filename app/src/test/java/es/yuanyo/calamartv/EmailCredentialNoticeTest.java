package es.yuanyo.calamartv;

import static org.junit.Assert.*;
import org.junit.Test;

public class EmailCredentialNoticeTest {
  @Test public void sameHintForUnknownAccountAndInvalidPassword() {
    String notice = EmailCredentialNotice.forCode("ERROR_INVALID_CREDENTIAL");
    assertNotNull(notice);
    assertTrue(notice.contains("Si te registraste con Google, inicia sesión con Google"));
    for (String code : new String[]{"ERROR_WRONG_PASSWORD", "ERROR_INVALID_LOGIN_CREDENTIALS", "ERROR_USER_NOT_FOUND"}) {
      assertEquals(notice, EmailCredentialNotice.forCode(code));
    }
    for (String code : new String[]{"ERROR_INVALID_EMAIL", "ERROR_TOO_MANY_REQUESTS", null}) assertNull(EmailCredentialNotice.forCode(code));
  }
}
