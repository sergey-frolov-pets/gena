package main

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
)

// Отправка Web Push: VAPID-ключи, шифрование по RFC 8291, чистка мёртвых подписок.
//
// Правило безопасности: в уведомлении никогда не бывает текста сообщения,
// только тип события и имя диалога или проекта. Сервер push (FCM/Mozilla)
// видит тело, поэтому переписка туда не попадает.

const (
	// vapidSubjectDefault — «кто отправитель» для VAPID JWT. Должен быть mailto: или https://.
	vapidSubjectDefault = "mailto:gena@gena-ai.space"
	// pushTTLSeconds — сколько push-сервис хранит уведомление, пока телефон offline.
	pushTTLSeconds = 600
	// pushSendTimeout — сколько ждём push-сервис на одну подписку.
	pushSendTimeout = 10 * time.Second
)

// PushPayload — тело уведомления для service worker.
type PushPayload struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	Tag   string `json:"tag,omitempty"`
	URL   string `json:"url,omitempty"`
}

// Pusher — отправка уведомлений подпискам.
type Pusher struct {
	public  string
	private string
	subject string
	store   *PushStore
	client  *http.Client
}

// LoadVAPIDKeys читает ключи: сначала окружение, потом JSON-файл
// `{"public":"…","private":"…"}` (права 0640, вне git).
func LoadVAPIDKeys(file string) (public, private string, err error) {
	public = strings.TrimSpace(os.Getenv("GENA_VAPID_PUBLIC"))
	private = strings.TrimSpace(os.Getenv("GENA_VAPID_PRIVATE"))
	if public != "" && private != "" {
		return public, private, nil
	}
	path := strings.TrimSpace(file)
	if path == "" {
		return "", "", nil
	}
	raw, readErr := os.ReadFile(path)
	if readErr != nil {
		if errors.Is(readErr, os.ErrNotExist) {
			// Файла нет — сервер работает без push, это не ошибка запуска.
			return "", "", nil
		}
		return "", "", fmt.Errorf("ключи VAPID: %w", readErr)
	}
	var parsed struct {
		Public  string `json:"public"`
		Private string `json:"private"`
	}
	if unmarshalErr := json.Unmarshal(raw, &parsed); unmarshalErr != nil {
		return "", "", fmt.Errorf("ключи VAPID: %w", unmarshalErr)
	}
	public = strings.TrimSpace(parsed.Public)
	private = strings.TrimSpace(parsed.Private)
	if public != "" && private != "" {
		return public, private, nil
	}
	return "", "", nil
}

// NewPusher собирает отправителя. Пустые ключи — push выключен.
func NewPusher(store *PushStore, public, private string) *Pusher {
	subject := strings.TrimSpace(os.Getenv("GENA_VAPID_SUBJECT"))
	if subject == "" {
		subject = vapidSubjectDefault
	}
	return &Pusher{
		public:  strings.TrimSpace(public),
		private: strings.TrimSpace(private),
		subject: subject,
		store:   store,
		client:  &http.Client{Timeout: pushSendTimeout},
	}
}

// Enabled — ключи заданы, отправлять можно.
func (p *Pusher) Enabled() bool {
	return p != nil && p.public != "" && p.private != ""
}

// PublicKey — открытый ключ для `pushManager.subscribe`.
func (p *Pusher) PublicKey() string {
	if p == nil {
		return ""
	}
	return p.public
}

// Send отправляет уведомление всем подпискам и убирает мёртвые (404/410).
// Ошибки отдельных подписок не прерывают рассылку: телефон мог уйти в offline.
func (p *Pusher) Send(ctx context.Context, subs []PushSubscription, payload PushPayload) int {
	if !p.Enabled() || len(subs) == 0 {
		return 0
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		log.Printf("push: тело не собралось: %v", err)
		return 0
	}
	options := &webpush.Options{
		Subscriber:      p.subject,
		TTL:             pushTTLSeconds,
		Urgency:         webpush.UrgencyNormal,
		VAPIDPublicKey:  p.public,
		VAPIDPrivateKey: p.private,
		HTTPClient:      p.client,
	}
	sent := 0
	for _, item := range subs {
		subscription := &webpush.Subscription{
			Endpoint: item.Endpoint,
			Keys:     webpush.Keys{P256dh: item.P256DH, Auth: item.Auth},
		}
		response, sendErr := webpush.SendNotificationWithContext(ctx, raw, subscription, options)
		if response != nil {
			response.Body.Close()
		}
		switch {
		case sendErr != nil:
			log.Printf("push: %s… не ушло: %v", shortEndpoint(item.Endpoint), sendErr)
		case response != nil && (response.StatusCode == http.StatusNotFound || response.StatusCode == http.StatusGone):
			// Браузер снёс подписку — запись больше не нужна.
			if delErr := p.store.Delete(item.Endpoint); delErr != nil {
				log.Printf("push: мёртвая подписка %s… не удалилась: %v", shortEndpoint(item.Endpoint), delErr)
			}
		case response != nil && response.StatusCode >= 300:
			log.Printf("push: %s… ответил %d", shortEndpoint(item.Endpoint), response.StatusCode)
		default:
			sent++
		}
	}
	return sent
}

// SendAsync — отправка в фоне: HTTP-ответ клиенту не ждёт push-сервисы.
func (p *Pusher) SendAsync(subs []PushSubscription, payload PushPayload) {
	if !p.Enabled() || len(subs) == 0 {
		return
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 3*pushSendTimeout)
		defer cancel()
		p.Send(ctx, subs, payload)
	}()
}

// shortEndpoint — только хост для журнала: полный endpoint содержит ключ браузера.
func shortEndpoint(endpoint string) string {
	trimmed := strings.TrimPrefix(endpoint, "https://")
	if i := strings.IndexByte(trimmed, '/'); i > 0 {
		trimmed = trimmed[:i]
	}
	if len(trimmed) > 40 {
		trimmed = trimmed[:40]
	}
	return trimmed
}

// printVAPIDKeys печатает готовый JSON для -vapid-file.
// Ключи создаются один раз и дальше живут в /etc/gena-server/vapid.json (0640):
// приватный ключ подписи не должен попадать в git и в образ.
func printVAPIDKeys() error {
	public, private, err := generateVAPID()
	if err != nil {
		return err
	}
	payload := map[string]string{"public": public, "private": private}
	raw, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return err
	}
	fmt.Println(string(raw))
	return nil
}

// generateVAPID создаёт пару ключей: открытый — точка P-256 (65 байт),
// закрытый — 32 байта, оба в base64url без padding (формат VAPID).
func generateVAPID() (public, private string, err error) {
	key, genErr := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if genErr != nil {
		return "", "", genErr
	}
	privateBytes := make([]byte, 32)
	key.D.FillBytes(privateBytes)
	publicBytes := elliptic.Marshal(elliptic.P256(), key.X, key.Y)
	return base64.RawURLEncoding.EncodeToString(publicBytes),
		base64.RawURLEncoding.EncodeToString(privateBytes), nil
}
