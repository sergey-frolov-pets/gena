package main

import (
	"errors"
	"sync"
	"testing"
)

func testSub(endpoint, owner, device string) PushSubscription {
	return PushSubscription{
		Endpoint: endpoint,
		P256DH:   "p256dh-key",
		Auth:     "auth-secret",
		OwnerID:  owner,
		DeviceID: device,
	}
}

func TestPushStoreUpsertAndPersist(t *testing.T) {
	dir := t.TempDir()
	store, err := NewPushStore(dir)
	if err != nil {
		t.Fatalf("реестр: %v", err)
	}
	if err := store.Upsert(testSub("https://push.example/a", "", "dev-1")); err != nil {
		t.Fatalf("сохранение: %v", err)
	}
	if store.Count() != 1 {
		t.Fatalf("подписок %d, ждали 1", store.Count())
	}

	reopened, err := NewPushStore(dir)
	if err != nil {
		t.Fatalf("перечитывание: %v", err)
	}
	list := reopened.List()
	if len(list) != 1 || list[0].Endpoint != "https://push.example/a" || list[0].DeviceID != "dev-1" {
		t.Fatalf("после перезапуска: %+v", list)
	}
}

func TestPushStoreRepeatsSameEndpoint(t *testing.T) {
	store, _ := NewPushStore(t.TempDir())
	first := testSub("https://push.example/a", "", "dev-1")
	if err := store.Upsert(first); err != nil {
		t.Fatalf("первая подписка: %v", err)
	}
	second := testSub("https://push.example/a", "", "dev-1")
	second.Auth = "new-auth"
	if err := store.Upsert(second); err != nil {
		t.Fatalf("повторная подписка: %v", err)
	}
	list := store.List()
	if len(list) != 1 {
		t.Fatalf("подписок %d, ждали 1", len(list))
	}
	if list[0].Auth != "new-auth" {
		t.Fatalf("ключи не обновились: %q", list[0].Auth)
	}
	if list[0].CreatedAt == 0 {
		t.Fatal("нет времени создания")
	}
}

func TestPushStoreLimitPerOwner(t *testing.T) {
	store, _ := NewPushStore(t.TempDir())
	for i := 0; i < pushLimitPerOwner; i++ {
		endpoint := "https://push.example/" + string(rune('a'+i))
		if err := store.Upsert(testSub(endpoint, "gac_1", "")); err != nil {
			t.Fatalf("подписка %d: %v", i, err)
		}
	}
	// Одиннадцатая для того же кода — отказ, для другого владельца — можно.
	if err := store.Upsert(testSub("https://push.example/extra", "gac_1", "")); !errors.Is(err, ErrTooManyPushes) {
		t.Fatalf("ждали предел устройств, получили %v", err)
	}
	if err := store.Upsert(testSub("https://push.example/extra", "gac_2", "")); err != nil {
		t.Fatalf("другому владельцу отказано: %v", err)
	}
}

func TestPushStoreValidate(t *testing.T) {
	store, _ := NewPushStore(t.TempDir())
	cases := []PushSubscription{
		{Endpoint: "", P256DH: "k", Auth: "a"},
		{Endpoint: "http://push.example/a", P256DH: "k", Auth: "a"},
		{Endpoint: "https://push.example/a", P256DH: "", Auth: "a"},
		{Endpoint: "https://push.example/a", P256DH: "k", Auth: ""},
	}
	for i, item := range cases {
		if err := store.Upsert(item); !errors.Is(err, ErrPushBadRequest) {
			t.Fatalf("случай %d: ждали отказ, получили %v", i, err)
		}
	}
	if store.Count() != 0 {
		t.Fatalf("мусор попал в реестр: %d", store.Count())
	}
}

func TestPushStoreDeleteAndOwner(t *testing.T) {
	store, _ := NewPushStore(t.TempDir())
	_ = store.Upsert(testSub("https://push.example/a", "gac_1", ""))
	_ = store.Upsert(testSub("https://push.example/b", "gac_1", ""))
	_ = store.Upsert(testSub("https://push.example/c", "", ""))

	if err := store.Delete("https://push.example/a"); err != nil {
		t.Fatalf("удаление: %v", err)
	}
	if err := store.Delete("https://push.example/a"); !errors.Is(err, ErrPushNotFound) {
		t.Fatalf("повторное удаление: %v", err)
	}
	removed, err := store.DeleteOwner("gac_1")
	if err != nil || removed != 1 {
		t.Fatalf("снятие кода: removed=%d err=%v", removed, err)
	}
	if store.Count() != 1 {
		t.Fatalf("осталось %d, ждали только владельца", store.Count())
	}
}

func TestPushStoreConcurrentUpsert(t *testing.T) {
	dir := t.TempDir()
	store, _ := NewPushStore(dir)
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(n int) {
			defer wg.Done()
			endpoint := "https://push.example/" + string(rune('a'+n))
			owner := ""
			if n%2 == 0 {
				owner = "gac_2"
			}
			_ = store.Upsert(testSub(endpoint, owner, ""))
		}(i)
	}
	wg.Wait()
	if store.Count() != 20 {
		t.Fatalf("после гонки подписок %d, ждали 20", store.Count())
	}
	// Файл должен читаться: запись атомарная, мусора от гонки быть не должно.
	if _, err := NewPushStore(dir); err != nil {
		t.Fatalf("файл после гонки: %v", err)
	}
}
