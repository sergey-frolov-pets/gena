package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

// Напоминания о сроке кода доступа.
//
// За сутки до истечения и в момент истечения владельцу уходит push:
// «доступ «Петя» истекает через 5 ч». Текста переписки здесь нет, только
// имя кода — оно и так видно владельцу в списке доступов.
//
// Кому уходит: подпискам владельца (ownerID = ""). Устройства гостя
// напоминание о его же коде не получают — это внутренняя кухня сервера.
//
// Повторных уведомлений нет: состояние «о каком сроке уже сказали» лежит в
// push_reminders.json рядом с подписками. Если срок кода поменяли — ключ
// состояния другой, и напоминание придёт заново. Запись атомарная, 0600.

const (
	// reminderWindow — за сколько до истечения предупреждаем.
	reminderWindow = 24 * time.Hour
	// reminderInterval — как часто проверяем. Час — достаточно: окно сутки.
	reminderInterval = time.Hour
	// reminderStateFile — файл дедупликации рядом с push.json.
	reminderStateFile = "push_reminders.json"
	// reminderExpiredKey — ключ состояния для уже истёкшего кода.
	reminderExpiredKey int64 = -1
	// reminderLabelMax — длиннее имя кода в уведомление не влезет.
	reminderLabelMax = 60
)

// ReminderState — «о каком сроке кода уже уведомили»: id кода → метка срока.
type ReminderState struct {
	mu   sync.Mutex
	path string
	sent map[string]int64
}

// NewReminderState читает состояние; отсутствие файла — пусто.
func NewReminderState(dir string) (*ReminderState, error) {
	state := &ReminderState{
		path: filepath.Join(dir, reminderStateFile),
		sent: map[string]int64{},
	}
	raw, err := os.ReadFile(state.path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return state, nil
		}
		return nil, err
	}
	if len(strings.TrimSpace(string(raw))) == 0 {
		return state, nil
	}
	if err := json.Unmarshal(raw, &state.sent); err != nil {
		return nil, fmt.Errorf("состояние напоминаний: %w", err)
	}
	if state.sent == nil {
		state.sent = map[string]int64{}
	}
	return state, nil
}

// Marked — по этому коду и этому сроку уже уведомляли.
func (s *ReminderState) Marked(id string, key int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	value, ok := s.sent[id]
	return ok && value == key
}

// Mark запоминает отправку; ошибка записи не должна ломать рассылку.
func (s *ReminderState) Mark(id string, key int64) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.sent[id] = key
	return s.save()
}

// Prune забывает коды, которых больше нет: иначе файл растёт вечно.
func (s *ReminderState) Prune(alive map[string]bool) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	changed := false
	for id := range s.sent {
		if !alive[id] {
			delete(s.sent, id)
			changed = true
		}
	}
	if !changed {
		return nil
	}
	return s.save()
}

// save пишет состояние атомарно (0600).
func (s *ReminderState) save() error {
	raw, err := json.MarshalIndent(s.sent, "", "  ")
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

// AccessReminder — фоновая проверка сроков кодов доступа.
type AccessReminder struct {
	access *AccessStore
	push   *PushStore
	pusher *Pusher
	state  *ReminderState
	now    func() time.Time
	window time.Duration
	// send — куда отдавать уведомление; в тестах подменяется заглушкой.
	send func([]PushSubscription, PushPayload)
}

// NewAccessReminder собирает проверяльщика; now подменяется в тестах.
func NewAccessReminder(access *AccessStore, push *PushStore, pusher *Pusher, dir string) (*AccessReminder, error) {
	state, err := NewReminderState(dir)
	if err != nil {
		return nil, err
	}
	return &AccessReminder{
		access: access,
		push:   push,
		pusher: pusher,
		state:  state,
		now:    time.Now,
		window: reminderWindow,
		send:   pusher.SendAsync,
	}, nil
}

// Start запускает цикл проверок в фоне; push выключен — цикл не нужен.
func (r *AccessReminder) Start() {
	if !r.active() {
		return
	}
	go func() {
		ticker := time.NewTicker(reminderInterval)
		defer ticker.Stop()
		for {
			r.Check()
			<-ticker.C
		}
	}()
}

// Check проходит по кодам и отправляет то, о чём ещё не говорили.
// Возвращает число отправленных уведомлений (для тестов и журнала).
func (r *AccessReminder) Check() int {
	if !r.active() || r.access == nil {
		return 0
	}
	nowMs := r.now().UnixMilli()
	windowMs := r.window.Milliseconds()
	subs := r.push.ByOwner("")
	alive := map[string]bool{}
	sent := 0
	for _, code := range r.access.List() {
		alive[code.ID] = true
		if code.Blocked || code.ExpiresAt == 0 {
			continue
		}
		delta := code.ExpiresAt - nowMs
		var key int64
		var body string
		switch {
		case delta <= 0:
			key = reminderExpiredKey
			body = fmt.Sprintf("Срок доступа «%s» истёк", reminderLabel(code.Label))
		case delta <= windowMs:
			key = code.ExpiresAt
			body = fmt.Sprintf("Доступ «%s» истекает через %s", reminderLabel(code.Label), humanizeLeft(delta))
		default:
			continue
		}
		if r.state.Marked(code.ID, key) {
			continue
		}
		r.send(subs, PushPayload{
			Title: "Gena",
			Body:  body,
			Tag:   "access-" + code.ID,
			URL:   "/#/connections",
		})
		if err := r.state.Mark(code.ID, key); err != nil {
			log.Printf("напоминания доступа: состояние не записалось: %v", err)
		}
		sent++
	}
	if err := r.state.Prune(alive); err != nil {
		log.Printf("напоминания доступа: чистка состояния: %v", err)
	}
	return sent
}

// active — есть чем отправлять: заглушка в тестах или живые ключи VAPID.
func (r *AccessReminder) active() bool {
	if r == nil {
		return false
	}
	if r.send != nil {
		return true
	}
	return r.pusher.Enabled()
}

// humanizeLeft — «5 ч», «40 мин»: точность до часа, без «через 4 ч 37 мин».
func humanizeLeft(deltaMs int64) string {
	const hourMs = int64(time.Hour / time.Millisecond)
	if deltaMs >= hourMs {
		return fmt.Sprintf("%d ч", (deltaMs+hourMs-1)/hourMs)
	}
	minutes := (deltaMs + 59_999) / 60_000
	if minutes < 1 {
		minutes = 1
	}
	return fmt.Sprintf("%d мин", minutes)
}

// reminderLabel — имя кода без переводов строк, с обрезкой.
func reminderLabel(label string) string {
	label = strings.Join(strings.Fields(label), " ")
	if label == "" {
		return "без названия"
	}
	runes := []rune(label)
	if len(runes) > reminderLabelMax {
		return string(runes[:reminderLabelMax]) + "…"
	}
	return label
}
