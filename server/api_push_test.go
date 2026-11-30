package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// newPushTestServer собирает сервер с push-реестром; keys=false — без VAPID.
func newPushTestServer(t *testing.T, keys bool) (*httptest.Server, *PushStore) {
	t.Helper()
	dir := t.TempDir()
	store, err := NewStore(dir)
	if err != nil {
		t.Fatalf("хранилище: %v", err)
	}
	pushStore, err := NewPushStore(dir)
	if err != nil {
		t.Fatalf("подписки: %v", err)
	}
	var pusher *Pusher
	if keys {
		public, private, keyErr := generateVAPID()
		if keyErr != nil {
			t.Fatalf("ключи VAPID: %v", keyErr)
		}
		pusher = NewPusher(pushStore, public, private)
	}
	api := &API{
		store:   store,
		push:    pushStore,
		pusher:  pusher,
		name:    "test",
		started: time.Now(),
		token:   "secret",
	}
	mux := http.NewServeMux()
	api.routes(mux)
	srv := httptest.NewServer(withAuth(mux, "secret"))
	t.Cleanup(srv.Close)
	return srv, pushStore
}

func doDevice(t *testing.T, srv *httptest.Server, method, path string, body any, device string) (int, []byte) {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("тело: %v", err)
	}
	request, err := http.NewRequest(method, srv.URL+path, strings.NewReader(string(raw)))
	if err != nil {
		t.Fatalf("запрос: %v", err)
	}
	request.Header.Set("Authorization", "Bearer secret")
	request.Header.Set("Content-Type", "application/json")
	if device != "" {
		request.Header.Set("X-Gena-Device", device)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("запрос: %v", err)
	}
	defer response.Body.Close()
	var buf strings.Builder
	chunk := make([]byte, 4096)
	for {
		n, readErr := response.Body.Read(chunk)
		buf.Write(chunk[:n])
		if readErr != nil {
			break
		}
	}
	return response.StatusCode, []byte(buf.String())
}

func subscribeBody(device string) map[string]any {
	return map[string]any{
		"deviceId": device,
		"subscription": map[string]any{
			"endpoint": "https://push.example/" + device,
			"keys":     map[string]string{"p256dh": "dh-key", "auth": "auth-secret"},
		},
	}
}

func TestPushKeyWithoutVAPID(t *testing.T) {
	srv, _ := newPushTestServer(t, false)
	status, body := doDevice(t, srv, http.MethodGet, "/api/push/key", nil, "")
	if status != http.StatusOK {
		t.Fatalf("код %d, тело %s", status, body)
	}
	var payload struct {
		Enabled   bool   `json:"enabled"`
		PublicKey string `json:"publicKey"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		t.Fatalf("разбор: %v", err)
	}
	if payload.Enabled || payload.PublicKey != "" {
		t.Fatalf("без ключей push должен быть выключен: %+v", payload)
	}
}

func TestPushKeyWithVAPID(t *testing.T) {
	srv, _ := newPushTestServer(t, true)
	status, body := doDevice(t, srv, http.MethodGet, "/api/push/key", nil, "")
	if status != http.StatusOK {
		t.Fatalf("код %d", status)
	}
	var payload struct {
		Enabled   bool   `json:"enabled"`
		PublicKey string `json:"publicKey"`
	}
	_ = json.Unmarshal(body, &payload)
	if !payload.Enabled || payload.PublicKey == "" {
		t.Fatalf("ждали включённый push с ключом: %+v", payload)
	}
}

func TestPushSubscribeAndStatus(t *testing.T) {
	srv, store := newPushTestServer(t, true)
	status, body := doDevice(t, srv, http.MethodPost, "/api/push/subscriptions", subscribeBody("dev-1"), "dev-1")
	if status != http.StatusOK {
		t.Fatalf("подписка: код %d, тело %s", status, body)
	}
	if store.Count() != 1 {
		t.Fatalf("подписок %d, ждали 1", store.Count())
	}

	status, body = doDevice(t, srv, http.MethodGet, "/api/push/subscriptions", nil, "dev-1")
	if status != http.StatusOK {
		t.Fatalf("статус: код %d", status)
	}
	var payload struct {
		Count      int  `json:"count"`
		Subscribed bool `json:"subscribed"`
		Limit      int  `json:"limit"`
	}
	_ = json.Unmarshal(body, &payload)
	if payload.Count != 1 || !payload.Subscribed || payload.Limit != pushLimitPerOwner {
		t.Fatalf("статус: %+v", payload)
	}

	// Другое устройство того же владельца ещё не подписано.
	_, body = doDevice(t, srv, http.MethodGet, "/api/push/subscriptions", nil, "dev-2")
	_ = json.Unmarshal(body, &payload)
	if payload.Subscribed {
		t.Fatalf("чужое устройство считается подписанным: %+v", payload)
	}
}

func TestPushSubscribeRejectsHTTP(t *testing.T) {
	srv, store := newPushTestServer(t, true)
	body := map[string]any{
		"deviceId": "dev-1",
		"subscription": map[string]any{
			"endpoint": "http://push.example/dev-1",
			"keys":     map[string]string{"p256dh": "dh", "auth": "auth"},
		},
	}
	status, _ := doDevice(t, srv, http.MethodPost, "/api/push/subscriptions", body, "dev-1")
	if status != http.StatusBadRequest {
		t.Fatalf("ждали 400, получили %d", status)
	}
	if store.Count() != 0 {
		t.Fatalf("мусор сохранён: %d", store.Count())
	}
}

func TestPushSubscribeDisabled(t *testing.T) {
	srv, _ := newPushTestServer(t, false)
	status, _ := doDevice(t, srv, http.MethodPost, "/api/push/subscriptions", subscribeBody("dev-1"), "dev-1")
	if status != http.StatusServiceUnavailable {
		t.Fatalf("без ключей VAPID ждали 503, получили %d", status)
	}
}

func TestPushDeleteSubscription(t *testing.T) {
	srv, store := newPushTestServer(t, true)
	doDevice(t, srv, http.MethodPost, "/api/push/subscriptions", subscribeBody("dev-1"), "dev-1")

	status, _ := doDevice(t, srv, http.MethodDelete, "/api/push/subscriptions",
		map[string]string{"endpoint": "https://push.example/dev-1"}, "dev-1")
	if status != http.StatusNoContent {
		t.Fatalf("удаление: код %d", status)
	}
	if store.Count() != 0 {
		t.Fatalf("подписка осталась: %d", store.Count())
	}

	// Повторное удаление — тоже 204, клиент не должен видеть ошибку.
	status, _ = doDevice(t, srv, http.MethodDelete, "/api/push/subscriptions",
		map[string]string{"endpoint": "https://push.example/dev-1"}, "dev-1")
	if status != http.StatusNoContent {
		t.Fatalf("повторное удаление: код %d", status)
	}
}

func TestPushTestWithoutSubscription(t *testing.T) {
	srv, _ := newPushTestServer(t, true)
	status, _ := doDevice(t, srv, http.MethodPost, "/api/push/test", nil, "dev-1")
	if status != http.StatusNotFound {
		t.Fatalf("без подписки ждали 404, получили %d", status)
	}
}

func TestPushRecipientsSkipSourceDevice(t *testing.T) {
	srv, store := newPushTestServer(t, true)
	_ = srv
	_ = store.Upsert(testSub("https://push.example/sender", "", "dev-1"))
	_ = store.Upsert(testSub("https://push.example/other", "", "dev-2"))

	api := &API{push: store}
	request := httptest.NewRequest(http.MethodPost, "/api/sessions/x/messages", nil)
	request.Header.Set("X-Gena-Device", "dev-1")
	subs := api.pushRecipients(request, "", "")
	if len(subs) != 1 || subs[0].DeviceID != "dev-2" {
		t.Fatalf("отправитель получил своё уведомление: %+v", subs)
	}
}

func TestPushSubscriptionsRemovedWithAccessCode(t *testing.T) {
	dir := t.TempDir()
	store, _ := NewStore(dir)
	access, err := NewAccessStore(dir)
	if err != nil {
		t.Fatalf("коды: %v", err)
	}
	view, _, err := access.Create("гость", 0, nil, scopeFull)
	if err != nil {
		t.Fatalf("выпуск кода: %v", err)
	}
	pushStore, _ := NewPushStore(dir)
	_ = pushStore.Upsert(testSub("https://push.example/guest", view.ID, "dev-g"))

	api := &API{store: store, access: access, push: pushStore}
	mux := http.NewServeMux()
	api.routes(mux)
	srv := httptest.NewServer(withAuth(mux, "secret"))
	defer srv.Close()

	request, _ := http.NewRequest(http.MethodDelete, srv.URL+"/api/access/"+view.ID, nil)
	request.Header.Set("Authorization", "Bearer secret")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("удаление кода: %v", err)
	}
	response.Body.Close()
	if pushStore.Count() != 0 {
		t.Fatalf("подписки кода не снялись: %d", pushStore.Count())
	}
}
