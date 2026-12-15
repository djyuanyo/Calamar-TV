// Wait for the next document beyond a durable cursor. The idle listener does not poll Firestore.
export function waitForReport(query) {
  return new Promise((resolve, reject) => {
    const stop = query.limit(1).onSnapshot(snapshot => {
      if (snapshot.empty) return;
      stop();
      resolve(snapshot.docs[0]);
    }, reject);
  });
}

export function messageFor(report, phone) {
  const {title, target} = report.data();
  const kind = target.startsWith('l:') ? 'Película' : target.startsWith('e:') ? 'Evento' : 'Canal';
  return {
    token: phone.token,
    data: {reportId: report.id, installation: phone.installation, body: kind + ' · ' + title + ' no se reproduce'},
    android: {priority: 'high', ttl: 24 * 60 * 60 * 1000}
  };
}

export async function deliver(report, phone, messaging) {
  if (!phone || report.get('correctedAt')) return;
  try {
    await messaging.send(messageFor(report, phone));
  } catch (error) {
    // A replacement token can arrive later. Leave the registration available for renewal.
    if (!['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(error.code)) throw error;
    console.warn('El móvil receptor necesita renovar su registro FCM.');
  }
}
