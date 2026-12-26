// Запись примеров протокола Pico с настоящего кода GenaClaw.
//
// Программа поднимает канал pico, подключается к нему как браузер, шлёт кадры
// Gena из client.json и сохраняет всё, что ответил сервер. Собирается внутри
// модуля GenaClaw через `go run -overlay` (см. scripts/pico-fixtures.mjs),
// сам репозиторий GenaClaw при этом не меняется.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/gorilla/websocket"

	"github.com/sipeed/picoclaw/pkg/bus"
	"github.com/sipeed/picoclaw/pkg/channels/pico"
	"github.com/sipeed/picoclaw/pkg/config"
	"github.com/sipeed/picoclaw/pkg/media"
)

const (
	chatID    = "pico:ses-1"
	token     = "test-token"
	fixedTime = 1_800_000_000_000
)

// inbound — то, что сервер передал агенту из кадра Gena.
type inbound struct {
	Content string `json:"content"`
	Media   int    `json:"media"`
}

func check(err error) {
	if err != nil {
		panic(err)
	}
}

type recorder struct {
	conn    *websocket.Conn
	msgBus  *bus.MessageBus
	client  map[string]json.RawMessage
	frames  map[string]any
	inbound map[string]inbound
	ids     map[string]string
}

var uuidRe = regexp.MustCompile(`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`)

// stable заменяет случайные id и время постоянными, чтобы запись повторялась.
func (r *recorder) stable(value any) any {
	switch v := value.(type) {
	case string:
		return uuidRe.ReplaceAllStringFunc(v, func(id string) string {
			if _, ok := r.ids[id]; !ok {
				r.ids[id] = fmt.Sprintf("srv-%d", len(r.ids)+1)
			}
			return r.ids[id]
		})
	case []any:
		for i := range v {
			v[i] = r.stable(v[i])
		}
	case map[string]any:
		// Порядок ключей фиксируем: от него зависят номера id.
		for _, key := range slices.Sorted(maps.Keys(v)) {
			item := v[key]
			if _, ok := item.(float64); ok && (key == "timestamp" || key == "latest" || key == "server_time") {
				v[key] = fixedTime
				continue
			}
			v[key] = r.stable(item)
		}
	}
	return value
}

func (r *recorder) read(name string) {
	check(r.conn.SetReadDeadline(time.Now().Add(5 * time.Second)))
	var frame map[string]any
	check(r.conn.ReadJSON(&frame))
	r.frames[name] = r.stable(frame)
}

func (r *recorder) send(name string) {
	raw, ok := r.client[name]
	if !ok {
		panic("нет кадра в client.json: " + name)
	}
	check(r.conn.WriteMessage(websocket.TextMessage, raw))
}

func (r *recorder) accept(name string) {
	select {
	case msg := <-r.msgBus.InboundChan():
		r.inbound[name] = inbound{Content: msg.Content, Media: len(msg.Media)}
	case <-time.After(5 * time.Second):
		panic("сервер не принял кадр: " + name)
	}
}

func outbound(content string, raw map[string]string) bus.OutboundMessage {
	return bus.OutboundMessage{
		ChatID:  chatID,
		Content: content,
		Context: bus.InboundContext{Channel: "pico", ChatID: chatID, Raw: raw},
	}
}

func main() {
	ctx := context.Background()
	clientRaw, err := os.ReadFile(os.Args[1])
	check(err)
	r := &recorder{
		msgBus:  bus.NewMessageBus(),
		frames:  map[string]any{},
		inbound: map[string]inbound{},
		ids:     map[string]string{},
	}
	check(json.Unmarshal(clientRaw, &r.client))

	settings := &config.PicoSettings{
		Streaming: config.StreamingConfig{Enabled: true, MinGrowthChars: 1},
	}
	settings.SetToken(token)
	ch, err := pico.NewPicoChannel(&config.Channel{
		Type:        config.ChannelPico,
		Enabled:     true,
		Placeholder: config.PlaceholderConfig{Enabled: true, Text: []string{"Думаю…"}},
	}, settings, r.msgBus)
	check(err)
	// Шлюз складывает присланные файлы во временную папку; своя — чтобы не сорить.
	tmp, err := os.MkdirTemp("", "pico-fixtures-")
	check(err)
	defer os.RemoveAll(tmp)
	check(os.Setenv("TMPDIR", tmp))
	check(os.MkdirAll(media.TempDir(), 0o700))
	store := media.NewFileMediaStore()
	ch.SetMediaStore(store)
	check(ch.Start(ctx))
	defer ch.Stop(ctx)

	// Подключаемся как браузер: токен — subprotocol, сессия — в адресе.
	srv := httptest.NewServer(http.HandlerFunc(ch.ServeHTTP))
	defer srv.Close()
	dialer := websocket.Dialer{Subprotocols: []string{"token." + token}}
	url := "ws" + strings.TrimPrefix(srv.URL, "http") + "/pico/ws?session_id=ses-1"
	conn, resp, err := dialer.Dial(url, nil)
	check(err)
	defer conn.Close()
	r.conn = conn

	// Кадры Gena, на которые сервер отвечает сразу.
	r.send("ping")
	r.read("pong")
	r.send("cancelIdle")
	r.read("cancelRejected")
	r.send("emptyMessage")
	r.read("error")
	for _, name := range []string{"message", "messageWithImage", "messageWithChunks"} {
		r.send(name)
		r.accept(name)
	}
	// GenaClaw 2aa16a1 принимает вложение без `type` за картинку и отклоняет файл.
	r.send("messageWithFile")
	r.read("fileRejected")

	// Один ход агента: индикатор, заглушка, шаги, стрим ответа.
	stopTyping, err := ch.StartTyping(ctx, chatID)
	check(err)
	r.read("typingStart")
	_, err = ch.SendPlaceholder(ctx, chatID)
	check(err)
	r.read("placeholder")
	streamer, err := ch.BeginStream(ctx, chatID)
	check(err)
	reasoning := streamer.(bus.ReasoningStreamer)
	check(reasoning.UpdateReasoning(ctx, "думаю"))
	r.read("thoughtCreate")
	check(reasoning.FinalizeReasoning(ctx, "думаю дальше"))
	r.read("thoughtUpdate")
	_, err = ch.Send(ctx, outbound("Читаю README.md", map[string]string{
		"message_kind": "tool_calls",
		"model_name":   "gpt-5.4",
		"tool_calls":   `[{"id":"call_1","type":"function","function":{"name":"read_file","arguments":"{\"path\":\"README.md\"}"}}]`,
	}))
	check(err)
	r.read("toolCalls")
	r.send("cancelActive")
	r.read("cancelAccepted")
	r.accept("cancelActive")
	streamer.(interface{ SetModelName(string) }).SetModelName("gpt-5.4")
	streamer.(interface{ SetTurnUsage(int, int) }).SetTurnUsage(120, 30)
	check(streamer.Update(ctx, "При"))
	r.read("answerCreate")
	check(streamer.(bus.ContextUsageStreamer).FinalizeWithContext(ctx, "Привет", &bus.ContextUsage{
		UsedTokens: 150, TotalTokens: 1000, HistoryTokens: 100,
		CompressAtTokens: 900, SummarizeAtTokens: 700, UsedPercent: 16,
	}))
	r.read("answerUpdate")
	r.send("resume")
	r.read("resumeActive")
	stopTyping()
	r.read("typingStop")
	r.send("resume")
	r.read("resumeFinished")

	// Вложения и удаление сообщения.
	var parts []bus.MediaPart
	for _, file := range []struct{ name, contentType string }{
		{"photo.png", "image/png"}, {"report.pdf", "application/pdf"},
	} {
		path := filepath.Join(tmp, file.name)
		check(os.WriteFile(path, []byte("body"), 0o600))
		ref, storeErr := store.Store(path, media.MediaMeta{
			Filename: file.name, ContentType: file.contentType,
		}, "fixtures")
		check(storeErr)
		parts = append(parts, bus.MediaPart{Ref: ref, Caption: "вот файлы"})
	}
	ids, err := ch.SendMedia(ctx, bus.OutboundMediaMessage{ChatID: chatID, Parts: parts})
	check(err)
	r.read("attachments")
	check(ch.DeleteMessage(ctx, chatID, ids[0]))
	r.read("messageDelete")

	// Журнал GenaClaw занимает stdout, поэтому результат — в файл.
	file, err := os.Create(os.Args[3])
	check(err)
	defer file.Close()
	out := json.NewEncoder(file)
	out.SetEscapeHTML(false)
	out.SetIndent("", "  ")
	check(out.Encode(map[string]any{
		"genaclaw":    os.Args[2],
		"subprotocol": resp.Header.Get("Sec-WebSocket-Protocol"),
		"frames":      r.frames,
		"inbound":     r.inbound,
	}))
}
