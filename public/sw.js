/** 서비스 워커: 휴대폰 알림만 맡는다. 화면이나 자산을 저장해 두지 않는다. */

self.addEventListener("push", (event) => {
  const { title, body, path } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, icon: "./icons/icon-192.png", data: { path } }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openApp(event.notification.data.path));
});

/** 이미 열린 앱이 있으면 그 창에서 연다. 같은 주소(github.io)의 다른 앱은 건드리지 않는다. */
async function openApp(path) {
  const { scope } = self.registration;
  // 서비스 워커를 막 등록한 창은 아직 이 서비스 워커에 속하지 않는다.
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const opened = windows.find((client) => client.url.startsWith(scope));
  if (!opened) return self.clients.openWindow(`${scope}#/${path}`);
  opened.postMessage({ path });
  return opened.focus();
}
