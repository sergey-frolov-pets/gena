package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Напоминания о сроке кода доступа: окно сутки, одна отправка на срок,
// истёкший код даёт одно «истёк», заблокированный — молчит.

type reminderHarness struct {
	dir    string
	access *AccessStore
	push   *PushStore
	state  *ReminderState
	sent   []PushPayload
	now    time.Time
}

func newReminderHarness(t *testing.T) *reminderHarness {
	t.Helper()
	dir := t.TempDir()
	access, err := NewAccessStore(dir)
	if err != nil {
		t.Fatalf("коды доступа: %v", err)
	}
	push, err := NewPushStore(dir)
	if err != nil {
		t.Fatalf("подписки: %v", err)
	}
	if err := push.Upsert(PushSubscription{
		Endpoint: "https://push.example.com/owner-phone",
		P256DH:   "p256dh",
		Auth:     "auth",
	}); err != nil {
		t.Fatalf("подписка владельца: %v", err)
	}
	state, err := NewReminderState(dir)
	if err != nil {
		t.Fatalf("состояние: %v", err)
	}
	return &reminderHarness{
		dir:    dir,
		access: access,
		push:   push,
		state:  state,
		now:    time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC),
	}
}

func (h *reminderHarness) reminder() *AccessReminder {
	return &AccessReminder{
		access: h.access,
		push:   h.push,
		state:  h.state,
		now:    func() time.Time { return h.now },
		window: reminderWindow,
		send: func(_ []PushSubscription, payload PushPayload) {
			h.sent = append(h.sent, payload)
		},
	}
}

// code создаёт код доступа со сроком через d от «сейчас».
func (h *reminderHarness) code(t *testing.T, label string, d time.Duration) AccessView {
	t.Helper()
	view, _, err := h.access.Create(label, h.now.Add(d).UnixMilli(), nil, scopeFull)
	if err != nil {
		t.Fatalf("код «%s»: %v", label, err)
	}
	return view
}

func TestReminderSendsOnceWithinWindow(t *testing.T) {
	h := newReminderHarness(t)
	h.code(t, "Петя", 5*time.Hour)
	r := h.reminder()

	if got := r.Check(); got != 1 {
		t.Fatalf("первая проверка: отправок %d, ожидалось 1", got)
	}
	if len(h.sent) != 1 {
		t.Fatalf("уведомлений %d, ожидалось 1", len(h.sent))
	}
	if want := "Доступ «Петя» истекает через 5 ч"; h.sent[0].Body != want {
		t.Fatalf("тело %q, ожидалось %q", h.sent[0].Body, want)
	}
	if h.sent[0].URL != "/#/connections" {
		t.Fatalf("ссылка %q", h.sent[0].URL)
	}

	if got := r.Check(); got != 0 {
		t.Fatalf("повторная проверка: отправок %d, ожидалось 0", got)
	}
	// Час прошёл — срок тот же, значит повтор не нужен.
	h.now = h.now.Add(time.Hour)
	if got := r.Check(); got != 0 {
		t.Fatalf("через час: отправок %d, ожидалось 0", got)
	}
}

func TestReminderSkipsFarAndBlocked(t *testing.T) {
	h := newReminderHarness(t)
	h.code(t, "Далёкий", 30*time.Hour)
	blocked := h.code(t, "Закрытый", 2*time.Hour)
	yes := true
	if _, err := h.access.Update(blocked.ID, nil, &yes, nil, nil, nil); err != nil {
		t.Fatalf("блокировка: %v", err)
	}
	r := h.reminder()
	if got := r.Check(); got != 0 {
		t.Fatalf("отправок %d, ожидалось 0", got)
	}

	// Срок подошёл — далёкий код попадает в окно.
	h.now = h.now.Add(10 * time.Hour)
	if got := r.Check(); got != 1 {
		t.Fatalf("далёкий код в окне: отправок %d, ожидалось 1", got)
	}
}

func TestReminderNewExpirySendsAgain(t *testing.T) {
	h := newReminderHarness(t)
	view := h.code(t, "Гость", 3*time.Hour)
	r := h.reminder()
	if got := r.Check(); got != 1 {
		t.Fatalf("первое напоминание: %d", got)
	}

	later := h.now.Add(48 * time.Hour).UnixMilli()
	if _, err := h.access.Update(view.ID, nil, nil, &later, nil, nil); err != nil {
		t.Fatalf("продление: %v", err)
	}
	if got := r.Check(); got != 0 {
		t.Fatalf("после продления далеко: %d, ожидалось 0", got)
	}
	h.now = h.now.Add(46 * time.Hour)
	if got := r.Check(); got != 1 {
		t.Fatalf("после продления в окне: %d, ожидалось 1", got)
	}
	if len(h.sent) != 2 {
		t.Fatalf("уведомлений %d, ожидалось 2", len(h.sent))
	}
}

func TestReminderExpiredOnce(t *testing.T) {
	h := newReminderHarness(t)
	h.code(t, "Петя", 2*time.Hour)
	r := h.reminder()
	r.Check()

	h.now = h.now.Add(3 * time.Hour)
	if got := r.Check(); got != 1 {
		t.Fatalf("после истечения: %d, ожидалось 1", got)
	}
	if want := "Срок доступа «Петя» истёк"; h.sent[len(h.sent)-1].Body != want {
		t.Fatalf("тело %q, ожидалось %q", h.sent[len(h.sent)-1].Body, want)
	}
	h.now = h.now.Add(2 * time.Hour)
	if got := r.Check(); got != 0 {
		t.Fatalf("повтор после истечения: %d, ожидалось 0", got)
	}
}

func TestReminderPrunesState(t *testing.T) {
	h := newReminderHarness(t)
	view := h.code(t, "Временный", 4*time.Hour)
	r := h.reminder()
	if got := r.Check(); got != 1 {
		t.Fatalf("напоминание: %d", got)
	}
	if err := h.access.Delete(view.ID); err != nil {
		t.Fatalf("удаление кода: %v", err)
	}
	r.Check()

	raw, err := os.ReadFile(filepath.Join(h.dir, reminderStateFile))
	if err != nil {
		t.Fatalf("файл состояния: %v", err)
	}
	if len(raw) > 8 {
		t.Fatalf("состояние не почистилось: %s", raw)
	}
}

func TestHumanizeLeft(t *testing.T) {
	cases := map[int64]string{
		30 * 60 * 1000:            "30 мин",
		59 * 60 * 1000:            "59 мин",
		60 * 60 * 1000:            "1 ч",
		4*60*60*1000 + 37*60*1000: "5 ч",
		23*60*60*1000 + 1:         "24 ч",
		1:                         "1 мин",
	}
	for delta, want := range cases {
		if got := humanizeLeft(delta); got != want {
			t.Fatalf("humanizeLeft(%d) = %q, ожидалось %q", delta, got, want)
		}
	}
}

func TestReminderLabel(t *testing.T) {
	if got := reminderLabel("  Петя\nвторой  "); got != "Петя второй" {
		t.Fatalf("переводы строк не схлопнулись: %q", got)
	}
	if got := reminderLabel(""); got != "без названия" {
		t.Fatalf("пустое имя: %q", got)
	}
	long := ""
	for i := 0; i < reminderLabelMax+10; i++ {
		long += "я"
	}
	got := []rune(reminderLabel(long))
	if len(got) != reminderLabelMax+1 || got[len(got)-1] != '…' {
		t.Fatalf("обрезка: %d знаков, хвост %q", len(got), got[len(got)-1])
	}
}

func TestReminderInactiveWithoutKeys(t *testing.T) {
	h := newReminderHarness(t)
	h.code(t, "Гость", time.Hour)
	r := &AccessReminder{access: h.access, push: h.push, state: h.state, now: func() time.Time { return h.now }}
	if got := r.Check(); got != 0 {
		t.Fatalf("без ключей и заглушки: %d, ожидалось 0", got)
	}
	if len(h.sent) != 0 {
		t.Fatalf("уведомления не должны уходить")
	}
}
