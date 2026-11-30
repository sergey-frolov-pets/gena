package main

import (
	"errors"
	"net/http"
	"strings"
)

// Ручки Web Push и триггеры уведомлений.
//
// Авторизация та же, что у сессий (withAuth): мастер-токен — владелец,
// гостевой код — AccessID. Подписка всегда привязана к тому, кто её создал:
// при отзыве кода его устройства снимаются (pushStore.DeleteOwner).
//
// В уведомлении нет текста сообщений — только тип события и имя диалога/проекта.

func (a *API) routesPush(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/push/key", a.pushKey)
	mux.HandleFunc("GET /api/push/subscriptions", a.listPushSubscriptions)
	mux.HandleFunc("POST /api/push/subscriptions", a.savePushSubscription)
	mux.HandleFunc("DELETE /api/push/subscriptions", a.deletePushSubscription)
	mux.HandleFunc("POST /api/push/test", a.testPush)
}

// pushKey отдаёт открытый ключ VAPID: без него браузер не подпишется.
func (a *API) pushKey(w http.ResponseWriter, r *http.Request) {
	enabled := a.pusher != nil && a.pusher.Enabled()
	payload := map[string]any{"enabled": enabled}
	if enabled {
		payload["publicKey"] = a.pusher.PublicKey()
	}
	writeJSON(w, http.StatusOK, payload)
}

// listPushSubscriptions — состояние для панели: сколько устройств и есть ли это.
func (a *API) listPushSubscriptions(w http.ResponseWriter, r *http.Request) {
	p := principalOf(r)
	device := deviceIDOf(r)
	count := 0
	subscribed := false
	if a.push != nil {
		count = a.push.CountOwner(ownerKeyOf(p))
		if device != "" {
			for _, item := range a.push.ByOwner(ownerKeyOf(p)) {
				if item.DeviceID == device {
					subscribed = true
					break
				}
			}
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"count":      count,
		"subscribed": subscribed,
		"limit":      pushLimitPerOwner,
	})
}

// savePushSubscription принимает endpoint и ключи шифрования от браузера.
func (a *API) savePushSubscription(w http.ResponseWriter, r *http.Request) {
	if a.push == nil {
		writeError(w, http.StatusServiceUnavailable, "push на сервере выключен")
		return
	}
	if a.pusher == nil || !a.pusher.Enabled() {
		writeError(w, http.StatusServiceUnavailable, "push на сервере выключен: нет ключей VAPID")
		return
	}
	var body struct {
		DeviceID     string `json:"deviceId"`
		Subscription struct {
			Endpoint string `json:"endpoint"`
			Keys     struct {
				P256DH string `json:"p256dh"`
				Auth   string `json:"auth"`
			} `json:"keys"`
		} `json:"subscription"`
	}
	if !decodeBody(w, r, &body) {
		return
	}
	p := principalOf(r)
	sub := PushSubscription{
		Endpoint: body.Subscription.Endpoint,
		P256DH:   body.Subscription.Keys.P256DH,
		Auth:     body.Subscription.Keys.Auth,
		DeviceID: firstNonEmpty(body.DeviceID, deviceIDOf(r)),
		OwnerID:  ownerKeyOf(p),
		Label:    p.Label,
	}
	if err := a.push.Upsert(sub); err != nil {
		a.fail(w, err, "не сохранил подписку push")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"count": a.push.CountOwner(sub.OwnerID)})
}

// deletePushSubscription снимает подписку: endpoint в теле или в ?endpoint=.
func (a *API) deletePushSubscription(w http.ResponseWriter, r *http.Request) {
	if a.push == nil {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	endpoint := strings.TrimSpace(r.URL.Query().Get("endpoint"))
	if endpoint == "" {
		var body struct {
			Endpoint string `json:"endpoint"`
		}
		if !decodeBody(w, r, &body) {
			return
		}
		endpoint = strings.TrimSpace(body.Endpoint)
	}
	if endpoint == "" {
		writeError(w, http.StatusBadRequest, "не указан endpoint подписки")
		return
	}
	// Чужую подписку снять нельзя: ищем только среди своих устройств.
	p := principalOf(r)
	found := false
	for _, item := range a.push.ByOwner(ownerKeyOf(p)) {
		if item.Endpoint == endpoint {
			found = true
			break
		}
	}
	if !found {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if err := a.push.Delete(endpoint); err != nil && !errors.Is(err, ErrPushNotFound) {
		a.fail(w, err, "не снял подписку push")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// testPush — проверочное уведомление подпискам текущего устройства.
func (a *API) testPush(w http.ResponseWriter, r *http.Request) {
	if a.pusher == nil || !a.pusher.Enabled() {
		writeError(w, http.StatusServiceUnavailable, "push на сервере выключен: нет ключей VAPID")
		return
	}
	p := principalOf(r)
	device := deviceIDOf(r)
	subs := make([]PushSubscription, 0, 2)
	for _, item := range a.push.ByOwner(ownerKeyOf(p)) {
		if device == "" || item.DeviceID == device {
			subs = append(subs, item)
		}
	}
	if len(subs) == 0 {
		writeError(w, http.StatusNotFound, "нет подписки: сначала подключите push")
		return
	}
	sent := a.pusher.Send(r.Context(), subs, PushPayload{
		Title: "Gena",
		Body:  "Проверка связи: уведомления работают",
		Tag:   "gena-test",
	})
	writeJSON(w, http.StatusOK, map[string]any{"sent": sent})
}

// ---------------------------------------------------------------- триггеры --

// notifyMessage — push о сообщении, пришедшем извне (другое устройство, PicoClaw).
// Текста нет: сервер push не должен видеть переписку.
func (a *API) notifyMessage(r *http.Request, session Session) {
	if a.pusher == nil || !a.pusher.Enabled() {
		return
	}
	subs := a.pushRecipients(r, session.ProjectID, session.OwnerID)
	if len(subs) == 0 {
		return
	}
	a.pusher.SendAsync(subs, PushPayload{
		Title: "Gena",
		Body:  "Новое сообщение в диалоге «" + shortTitle(session.Title) + "»",
		Tag:   "session-" + session.ID,
		URL:   "./#/chat",
	})
}

// notifySession — push о новом диалоге в проекте.
func (a *API) notifySession(r *http.Request, session Session) {
	if a.pusher == nil || !a.pusher.Enabled() {
		return
	}
	subs := a.pushRecipients(r, session.ProjectID, session.OwnerID)
	if len(subs) == 0 {
		return
	}
	body := "Новый диалог"
	if session.ProjectID != "" {
		if project, err := a.store.GetProject(session.ProjectID); err == nil && strings.TrimSpace(project.Name) != "" {
			body = "Новый диалог в проекте «" + shortTitle(project.Name) + "»"
		}
	}
	a.pusher.SendAsync(subs, PushPayload{
		Title: "Gena",
		Body:  body,
		Tag:   "session-" + session.ID,
		URL:   "./#/chat",
	})
}

// pushRecipients — кому отправлять: владелец сервера, создатель сессии и гости
// с доступом к проекту. Устройство-источник исключается, иначе человек получит
// уведомление о собственном действии.
func (a *API) pushRecipients(r *http.Request, projectID, sessionOwner string) []PushSubscription {
	if a.push == nil {
		return nil
	}
	device := deviceIDOf(r)
	subs := make([]PushSubscription, 0, 4)
	for _, item := range a.push.List() {
		if device != "" && item.DeviceID == device {
			continue
		}
		switch {
		case item.OwnerID == "":
			// Владелец сервера видит всё.
			subs = append(subs, item)
		case item.OwnerID == sessionOwner:
			// Создатель диалога — участник по определению.
			subs = append(subs, item)
		case projectID != "" && a.access != nil:
			view, ok := a.access.ByID(item.OwnerID)
			if !ok || view.Blocked || view.Expired {
				continue
			}
			if principalCanSeeProject(view.Projects, projectID) {
				subs = append(subs, item)
			}
		}
	}
	return subs
}

// principalCanSeeProject — та же логика, что Principal.CanSeeProject, но по списку id.
func principalCanSeeProject(projects []string, projectID string) bool {
	if len(projects) == 0 {
		return true
	}
	if projectID == "" {
		return false
	}
	for _, id := range projects {
		if id == projectID {
			return true
		}
	}
	return false
}

// ownerKeyOf — владелец подписки: пусто для мастер-токена, AccessID для гостя.
func ownerKeyOf(p Principal) string {
	if p.IsOwner() {
		return ""
	}
	return p.AccessID
}

// deviceIDOf — id устройства из заголовка; чистим так же, как при записи.
func deviceIDOf(r *http.Request) string {
	return cleanDeviceID(r.Header.Get("X-Gena-Device"))
}

// shortTitle — имя диалога/проекта для тела уведомления.
func shortTitle(value string) string {
	value = strings.TrimSpace(strings.ReplaceAll(value, "\n", " "))
	if value == "" {
		return "без названия"
	}
	runes := []rune(value)
	if len(runes) > 60 {
		return string(runes[:59]) + "…"
	}
	return value
}

// firstNonEmpty — первый непустой из двух: заголовок устройства или тело запроса.
func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return value
		}
	}
	return ""
}
