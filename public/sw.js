self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('push',e=>{const d=e.data?e.data.json():{};
 e.waitUntil(self.registration.showNotification(d.title||'Veyra',{body:d.body||'',tag:d.tag,renotify:!!d.tag,data:d.url||'/notifications.html'}));});
self.addEventListener('notificationclick',e=>{e.notification.close();e.waitUntil(self.clients.openWindow(e.notification.data||'/notifications.html'));});
