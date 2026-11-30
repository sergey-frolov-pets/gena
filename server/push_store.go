package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Подписки Web Push: по одной записи на браузер/устройство.
//
// Хранятся рядом с сессиями в push.json, права 0600, запись атомарная.
// В записи нет ни текста сообщений, ни токенов: только endpoint браузера,
// ключи шифрования (p256dh/auth), id устройства и владелец подписки.

const (
	// pushFile — файл подписок рядом с сессиями и кодами доступа.
	pushFile = "push.json"
	// pushLimitPerOwner — больше 10 устройств на один мастер-токен или код доступа не нужно:
	// это личные телефоны и ноутбуки, а не рассылка.
	pushLimitPerOwner = 10
	// pushEndpointMax — разумный предел длины endpoint (у FCM бывает ~200 символов).
	pushEndpointMax = 1024
)

var (
	ErrPushNotFound   = errors.New("подписка не найдена")
	ErrTooManyPushes  = errors.New("достигнут предел устройств для push")
	ErrPushBadRequest = errors.New("некорректная подписка push")
)

// PushSubscription — подписка браузера. OwnerID — код доступа ("gac_…"),
// пусто — владелец сервера (мастер-токен).
type PushSubscription struct {
	Endpoint  string `json:"endpoint"`
	P256DH    string `json:"p256dh"`
	Auth      string `json:"auth"`
	DeviceID  string `json:"deviceId,omitempty"`
	OwnerID   string `json:"ownerId,omitempty"`
	Label     string `json:"label,omitempty"`
	CreatedAt int64  `json:"createdAt"`
}

// PushStore — реестр подписок с блокировкой на всё: подписок мало,
// а гонки между браузером и пушащим триггером реальны.
type PushStore struct {
	mu    sync.Mutex
	path  string
	items map[string]PushSubscription
}

// NewPushStore читает реестр; отсутствие файла — пустой список.
func NewPushStore(dir string) (*PushStore, error) {
	store := &PushStore{path: filepath.Join(dir, pushFile), items: map[string]PushSubscription{}}
	raw, err := os.ReadFile(store.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return store, nil
		}
		return nil, err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return store, nil
	}
	var list []PushSubscription
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, fmt.Errorf("подписки push: %w", err)
	}
	for _, item := range list {
		if item.Endpoint != "" {
			store.items[item.Endpoint] = item
		}
	}
	return store, nil
}

// List отдаёт копию всех подписок.
func (s *PushStore) List() []PushSubscription {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]PushSubscription, 0, len(s.items))
	for _, item := range s.items {
		out = append(out, item)
	}
	return out
}

// Count — сколько подписок всего.
func (s *PushStore) Count() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.items)
}

// CountOwner — сколько устройств у владельца или кода доступа.
func (s *PushStore) CountOwner(ownerID string) int {
	s.mu.Lock()
	defer s.mu.Unlock()
	count := 0
	for _, item := range s.items {
		if item.OwnerID == ownerID {
			count++
		}
	}
	return count
}

// ByOwner — подписки одного владельца (мастер-токен: ownerID = "").
func (s *PushStore) ByOwner(ownerID string) []PushSubscription {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]PushSubscription, 0, 2)
	for _, item := range s.items {
		if item.OwnerID == ownerID {
			out = append(out, item)
		}
	}
	return out
}

// Upsert сохраняет подписку: один endpoint — одна запись, повторная подписка
// того же браузера просто обновляет ключи. Лимит считается по владельцу.
func (s *PushStore) Upsert(sub PushSubscription) error {
	sub.Endpoint = strings.TrimSpace(sub.Endpoint)
	sub.P256DH = strings.TrimSpace(sub.P256DH)
	sub.Auth = strings.TrimSpace(sub.Auth)
	sub.DeviceID = cleanDeviceID(sub.DeviceID)
	if err := validatePushSubscription(sub); err != nil {
		return err
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if existing, ok := s.items[sub.Endpoint]; ok && existing.OwnerID != sub.OwnerID {
		// Endpoint сменил владельца (гость вышел, вошёл владелец) — запись переписываем.
		delete(s.items, sub.Endpoint)
	}
	owner := 0
	for _, item := range s.items {
		if item.OwnerID == sub.OwnerID && item.Endpoint != sub.Endpoint {
			owner++
		}
	}
	if owner >= pushLimitPerOwner {
		return ErrTooManyPushes
	}
	if old, ok := s.items[sub.Endpoint]; ok {
		sub.CreatedAt = old.CreatedAt
	}
	if sub.CreatedAt == 0 {
		sub.CreatedAt = time.Now().UnixMilli()
	}
	s.items[sub.Endpoint] = sub
	return s.save()
}

// Delete снимает подписку по endpoint; отсутствие — не ошибка для клиента.
func (s *PushStore) Delete(endpoint string) error {
	endpoint = strings.TrimSpace(endpoint)
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.items[endpoint]; !ok {
		return ErrPushNotFound
	}
	delete(s.items, endpoint)
	return s.save()
}

// DeleteOwner снимает все подписки владельца — вызывается при отзыве кода доступа
// и при его истечении: гость без кода не должен получать уведомления.
func (s *PushStore) DeleteOwner(ownerID string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	removed := 0
	for endpoint, item := range s.items {
		if item.OwnerID == ownerID {
			delete(s.items, endpoint)
			removed++
		}
	}
	if removed == 0 {
		return 0, nil
	}
	return removed, s.save()
}

// save пишет реестр атомарно (0600), как коды доступа и сессии.
func (s *PushStore) save() error {
	list := make([]PushSubscription, 0, len(s.items))
	for _, item := range s.items {
		list = append(list, item)
	}
	raw, err := json.MarshalIndent(list, "", "  ")
	if err != nil {
		return err
	}
	tmp := s.path + ".tmp"
	if err := os.WriteFile(tmp, raw, 0o600); err != nil {
		return fmt.Errorf("запись %s: %w", tmp, err)
	}
	if err := os.Rename(tmp, s.path); err != nil {
		return fmt.Errorf("переименование %s: %w", s.path, err)
	}
	return nil
}

// validatePushSubscription отсекает мусор до записи на диск.
func validatePushSubscription(sub PushSubscription) error {
	if sub.Endpoint == "" {
		return fmt.Errorf("%w: пустой endpoint", ErrPushBadRequest)
	}
	if len(sub.Endpoint) > pushEndpointMax || !strings.HasPrefix(sub.Endpoint, "https://") {
		return fmt.Errorf("%w: endpoint должен быть https-адресом", ErrPushBadRequest)
	}
	if sub.P256DH == "" || sub.Auth == "" {
		return fmt.Errorf("%w: нет ключей шифрования", ErrPushBadRequest)
	}
	return nil
}

// cleanDeviceID оставляет только безопасные символы: id приходит от браузера.
func cleanDeviceID(id string) string {
	id = strings.TrimSpace(id)
	var b strings.Builder
	for _, r := range id {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
			b.WriteRune(r)
		}
	}
	out := b.String()
	if len(out) > 64 {
		out = out[:64]
	}
	return out
}
